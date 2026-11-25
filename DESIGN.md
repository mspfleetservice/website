---
name: MSP Fleet Service
description: A one-page business card set as a terminal wayfinding sign in black, red and white.
colors:
  red: "#C8102E"
  black: "#0A0A0A"
  white: "#FFFFFF"
  white-secondary: "rgb(255 255 255 / 0.72)"
  white-outline: "rgb(255 255 255 / 0.6)"
  white-seam: "rgb(255 255 255 / 0.24)"
typography:
  display:
    fontFamily: "Hind, Frutiger, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "6rem"
    fontWeight: 600
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Hind, Frutiger, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "4rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.005em"
  title:
    fontFamily: "Hind, Frutiger, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.005em"
  body:
    fontFamily: "Hind, Frutiger, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.7rem"
    fontWeight: 500
    lineHeight: 1.25
rounded:
  tile: "0.575rem"
spacing:
  module: "5.75rem"
  gutter: "3.5rem"
  measure: "100rem"
components:
  head:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    typography: "{typography.display}"
    padding: "3.85rem 3.5rem 3.15rem"
  blade:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    typography: "{typography.title}"
    padding: "0.92rem 3.5rem"
  blade-call:
    backgroundColor: "{colors.red}"
    textColor: "{colors.white}"
    typography: "{typography.headline}"
    padding: "0.92rem 3.5rem"
  tile:
    textColor: "{colors.white}"
    rounded: "{rounded.tile}"
    size: "{spacing.module}"
  tile-inverted:
    backgroundColor: "{colors.white}"
    textColor: "{colors.black}"
    rounded: "{rounded.tile}"
    size: "{spacing.module}"
  tile-call:
    backgroundColor: "{colors.white}"
    textColor: "{colors.red}"
    rounded: "{rounded.tile}"
    size: "{spacing.module}"
  tile-call-inverted:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    rounded: "{rounded.tile}"
    size: "{spacing.module}"
  arrow:
    textColor: "{colors.red}"
    size: "4.025rem"
  arrow-call:
    textColor: "{colors.white}"
    size: "4.025rem"
---

# Design System: MSP Fleet Service

## Overview

**Creative North Star: "The Terminal Wayfinding Sign"**

The page is one satin black sign face hung at an airport curb. A head carries the name as the largest legend with one line under it, and three full-width blades share the rest of the height: the red Call blade directly under the head, then the address, then the email. Each blade is a destination: a pictogram tile, a white legend, and an arrow at the far end. Pressing a blade goes where it points. The sign is read at a glance from across a lane, so it is dense in meaning and sparse in material: three inks, one typeface at two weights, one module.

The system is flat and literal. The Call blade is a solid red field whose own edges set it off from the head and from the blade under it, one hairline seam divides the address and email blades, and nothing floats, glows or casts a shadow. Motion is a single authored moment, a red wipe that fills the Call blade from the left over a row that is already readable, plus a short reply to every hover, focus and press. The direction rejects the repair-shop template of a dark photo hero, a pair of buttons and three info cards.

**Key Characteristics:**
- A black sign face, white legends, one red, and white at three opacities for everything secondary.
- Hind at 500 and 600, set like sign legends: tight, balanced, large.
- One module, the pictogram tile, sizes every gap, row, corner and arrow.
- Three full-bleed blades of one height; the red Call blade comes first, directly under the head, and is the loudest, and one 1px seam divides the two black blades.
- Fluid sizes: every size is a `clamp()` between a phone floor and a wide-screen ceiling, and every type size carries a rem part so text grows with browser zoom.

## Colors

Three inks on a sign face: black ground, white legends, and one red that means "act here".

### Primary
- **Signal Red** (`red`): fills the Call blade and draws every arrow on the black blades. It is also the ink of the handset pictogram inside the Call blade's white tile. White on it measures 5.88:1; as an arrow on black it measures 3.37:1, above the 3:1 WCAG 1.4.11 asks of graphics.

### Neutral
- **Sign Black** (`black`): the whole ground, the head and the black blades; also the browser theme color, the scrollbar track and the ink of selected text. On the Call blade it becomes the inverted tile fill.
- **Legend White** (`white`): every primary legend, the name, pictogram strokes on black, the Call blade's tile fill and arrow, the 3px keyboard focus ring (19.8:1 on black), and, at 99% opacity, the ground of selected text.
- **Secondary White** (`white-secondary`): the one-line description under the name (10.25:1 on black).
- **Tile Outline White** (`white-outline`): the 1.5px outline of every tile at rest, and the scrollbar thumb.
- **Seam White** (`white-seam`): the 1px seam at the top of each black blade that does not sit directly under the Call blade; on the page that is the one seam, above the email blade. It is decorative; the legends carry the meaning.

### Named Rules
**The Three Inks Rule.** The sign face is black, red and white. Anything quieter than a legend is white at reduced opacity (72%, 60% or 24%), never a grey hex or a fourth hue.

**The One Red Rule.** Red fills the Call blade and draws the arrows. No legend, heading, tile outline or seam on the black face is red, and no text selection is red: selected text is the white inversion, a Legend White ground at 99% opacity (`rgb(255 255 255 / 0.99)`) and Sign Black ink, on every blade, the Call blade included. The ground stays just under opaque because WebKit paints an opaque selection ground translucent; at 99% it renders white in WebKit and Chromium, over the black face and over the red Call blade.

## Typography

**Display Font:** Hind (with Frutiger, Segoe UI, Helvetica Neue, Arial, sans-serif)
**Body Font:** Hind, the same family

**Character:** One humanist sans at two weights, self-hosted (Latin subset, weights 500 and 600 only, both preloaded, `font-display: swap`). Legends are tight, balanced with `text-wrap: balance`, and large enough to read from across a room.

### Hierarchy
The frontmatter records each size at its wide-screen ceiling; the full fluid value is listed here. Each middle term is the straight line through the size the page renders at 390px and at 1440px wide. Every size sits at its floor at 390px and below; the name, the description and the row legends reach their ceilings at 1440px, the Call legend at about 1500px.
- **Display** (600, `clamp(2.6rem, 1.3371rem + 5.181vw, 6rem)`, 0.95, -0.02em): the business name in the head, the largest legend on the sign.
- **Headline** (600, `clamp(1.7rem, 0.894rem + 3.3067vw, 4rem)`, 1.1, -0.005em): the Call blade legend, the largest row legend.
- **Title** (500, `clamp(1.16rem, 0.6623rem + 2.0419vw, 2.5rem)`, 1.1, -0.005em): the address and email legends. The floor is the largest size at which the email stays on one line at 375px wide. Legends wrap anywhere only as a last resort (`overflow-wrap: anywhere`).
- **Body** (500, `clamp(1.1rem, 0.8771rem + 0.9143vw, 1.7rem)`, 1.25): the one-line description under the name, in Secondary White, set 0.6em below it.

### Named Rules
**The Two Weights Rule.** Hind 600 sets the name and the Call legend; Hind 500 sets everything else. No third weight, no italic, no second family.

**The Fluid Ceiling Rule.** Every size is a `clamp()` that reaches its floor on phones and its ceiling on wide screens. A type size is `clamp(floor, rem + vw, ceiling)`, never viewport units alone, so browser zoom grows the text (WCAG 1.4.4; failure F94, https://www.w3.org/WAI/WCAG22/Techniques/failures/F94). A new type size takes the straight line through its sizes at 390px and 1440px wide. The spatial measures, the module and the gutter, are `clamp(floor, vw, ceiling)`.

**The Whole Parts Rule.** Long legends break between whole parts: the phone number, the street, the city line, and the state with its ZIP code each wrap as a unit, and the email breaks only after the `@`. From 375px wide the email sits on one line. A part breaks inside itself only when it alone is wider than its line, which happens below 320px wide or on a phone with increased text spacing; it then breaks between whole words, and the email may break before the `@`.

## Layout

The page is a two-row grid at least one small-viewport tall (`100svh`): the head, then the sign. The sign holds one address block, a grid of three equal rows (`repeat(3, 1fr)`), so the Call, address and email blades share the height under the head and keep one height.

Every blade is a three-column grid: the tile (one module), the legend (`minmax(0, 1fr)`), and the arrow (`auto`, right-aligned), vertically centered. The column gap is 0.34 module, the block padding 0.16 module, and the minimum blade height 1.64 module. The module is `clamp(3rem, 6.4vw, 5.75rem)`.

Blades and the head are full-bleed. Their content is inset by the gutter, `clamp(1.25rem, 3.9vw, 3.5rem)`, plus the device safe area, or by half the space beyond the 100rem measure, whichever is larger; from about 107rem the content stops widening while the fills run edge to edge. The head's padding is 1.1 gutter above, plus the top safe area, and 0.9 gutter below; the last blade adds the bottom safe area to its block padding.

Below 40rem the arrows shrink from 0.7 to 0.6 module. It is the page's one width breakpoint; every other size follows its `clamp()`.

**The One Module Rule.** The tile is the unit. Gaps, blade heights, padding, arrow size, arrow travel and the tile corner are fractions of it; nothing on the sign is sized on its own.

## Elevation & Depth

The sign is flat. There are no shadows, gradients or raised surfaces. Separation comes from the red Call blade and from 1px seams in Seam White. The Call blade's own edges stand in for seams: it draws none against the head, and the blade under it draws none either. Every other black blade starts with a seam, which on the page is the one seam, between the address and email blades. The Call blade's red fill is a separate layer under its content, reaching over the blade's 1px top edge, so it can wipe in on load without moving the legend.

### Named Rules
**The Flat Face Rule.** Depth is a seam or a fill, never a shadow. A new element sits on the face like a decal.

## Shapes

Blades are plain rectangles, full-bleed, with no corners. Tiles are square, one module on each side, with a slightly softened corner of one tenth of a module and a 1.5px outline. Pictograms are 48-unit SVGs drawn in `currentColor` with a 4-unit round stroke and round joins, scaled to 56% of the tile: a handset, a map pin, an envelope. Arrows are the same 48-unit grid with a 5-unit square stroke; the directions arrow is the right arrow turned 45 degrees up.

## Components

### Head
Quiet frame, loud name.
- **Content:** the name in Display, the description in Body and Secondary White below it.
- **Spacing:** gutter-based padding with the safe area on top; the Call blade's red field meets it with no seam.

### Call Blade
The primary action, first on the sign, directly under the head.
- **Rest:** Signal Red fill, legend in Headline, a white tile with a red handset, and a white arrow.
- **Hover, keyboard focus, press:** the tile inverts to a black fill with white ink; the arrow advances as on the black blades, and the motion is theirs. The white focus ring measures 5.88:1 on red.
- **Load:** the red layer scales in from the left over 700ms on `cubic-bezier(0.16, 1, 0.3, 1)`, the easing of every state reply. It is the only load animation on the page.

### Destination Blades
Each black blade is a link to one destination: the address opens directions, the email opens a message.
- **Rest:** Sign Black ground, white legend in Title, a tile with a Tile Outline White outline and white pictogram, and a red arrow (0.7 module) at the end.
- **Hover, keyboard focus, press:** the tile inverts to a white fill with black ink, and the arrow advances 0.25 module (0.4 module on press). Hover applies only on devices with a fine pointer that can hover. Keyboard focus also draws a 3px white ring 4px inside the blade.
- **Motion:** 160ms, `cubic-bezier(0.16, 1, 0.3, 1)`, on the tile's colors and the arrow's transform. With reduced motion requested, the tile still inverts at once and the arrow stays put.
- **Touch:** the tap highlight is off and the pressed state marks a tap. Each link blade, the Call blade included, carries an empty passive touch listener, the condition Apple documents for iOS Safari to apply `:active`.

### Pictogram Tile
- **Shape:** square, one module, corner one tenth of a module, 1.5px outline.
- **Colors:** transparent with a Tile Outline White outline on black blades, white with red ink on the Call blade; the inverted states are listed with each blade.

### Forced Colors and Print
- **Forced colors:** tile outlines take `CanvasText`, the Call blade gets a 2px `CanvasText` border and drops its red layer, and arrows take `LinkText`.
- **Print:** a white ground with black text and a black seam; the Call blade is outlined 2px in red instead of filled, tiles are outlined in black, and every arrow is red, the Call arrow included.

## Do's and Don'ts

### Do:
- **Do** size every new gap, height and icon as a fraction of the module (`clamp(3rem, 6.4vw, 5.75rem)`).
- **Do** write a new type size as `clamp(floor, rem + vw, ceiling)`, the straight line through its sizes at 390px and 1440px wide.
- **Do** keep red to the Call blade and the arrows.
- **Do** start each black blade with the 1px Seam White seam, except the blade directly under the Call blade; the red field is the edge there.
- **Do** set anything secondary in white at reduced opacity: 72% for text, 60% for outlines, 24% for seams.
- **Do** give every link blade all three states: the tile inverts, the arrow advances, and keyboard focus draws the 3px inset white ring.
- **Do** run every transition and the load wipe only under `prefers-reduced-motion: no-preference`; the color changes still happen without it.
- **Do** draw pictograms on the 48-unit grid with a 4-unit round stroke in `currentColor`.

### Don't:
- **Don't** add shadows, gradients or cards; the face is flat.
- **Don't** use a third weight or a second typeface.
- **Don't** size text in viewport units alone; browser zoom has to grow it (WCAG 1.4.4).
- **Don't** color a legend, heading, tile outline or seam red.
- **Don't** fill a tile at rest on a black blade; only the Call blade's tile is filled.
- **Don't** add a second load animation or motion that is not a reply to hover, focus or press.
