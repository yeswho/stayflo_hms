---
name: StayFlo HMS
description: A calm, exact register for hotel staff. Ink on paper, hairline rules, tabular figures.
colors:
  register-ink: "#18181b"
  paper-field: "#fafafa"
  sheet-white: "#ffffff"
  ruled-line: "#e4e4e7"
  field-edge: "#d4d4d8"
  pencil-grey: "#71717a"
  margin-tint: "#f4f4f5"
  correction-red: "oklch(0.577 0.245 27.325)"
  overdue-amber: "oklch(0.555 0.163 48.998)"
typography:
  headline:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.33
  title:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
  figure:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
    letterSpacing: "0"
    fontFeature: "tnum"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "20px"
  xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.register-ink}"
    textColor: "{colors.paper-field}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-outline:
    backgroundColor: "{colors.paper-field}"
    textColor: "{colors.register-ink}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
    height: "36px"
  button-outline-hover:
    backgroundColor: "{colors.margin-tint}"
  button-row-action:
    textColor: "{colors.pencil-grey}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  input:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.register-ink}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
    height: "36px"
  ledger-table:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.register-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
  ledger-group-row:
    backgroundColor: "{colors.margin-tint}"
    typography: "{typography.label}"
    padding: "6px 12px"
  badge-inactive:
    textColor: "{colors.pencil-grey}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "2px 8px"
  side-sheet:
    backgroundColor: "{colors.sheet-white}"
    width: "448px"
    padding: "20px"
---

# Design System: StayFlo HMS

## Overview

**Creative North Star: "The Front-Desk Ledger"**

StayFlo's staff screens read like a well-kept hotel register: ink on paper, ruled lines, figures in neat columns, and nothing on the page that isn't a record or a way to change one. Staff use it for whole shifts, often with a guest waiting at the counter. The interface should feel exact and unhurried. It is never decorative, and it never makes anyone wait for an animation.

The world is about 90% neutral monochrome. Depth comes from paper and lines, not from shadow: a pale paper field, white sheets with 1px rules, and darker ink for anything that matters. Colour is kept for meaning: an error, a balance due, and later room status. Because of that rarity, a red figure stops a night auditor.

Density is a feature. Tables are tight and scannable, numbers line up in tabular monospace, and editing happens in a side sheet that slides over the ledger without taking the user away from it.

**Key Characteristics:**
- Ink-on-paper monochrome, colour only for meaning
- 1px ruled lines instead of shadows or nested cards
- Tabular monospace for every room number, code, price, date and document number
- Dense, keyboard-first ledger tables; create and edit in a right-hand side sheet
- Motion only where it explains a change of place (the sheet), never on keyboard actions

## Colors

A monochrome register with one red pen.

### Primary
- **Register Ink**: the ink of the ledger. Body text, headings, primary buttons, focus rings and text selection. Primary actions are ink-filled, not coloured.

### Neutral
- **Paper Field**: the page background behind every sheet. Also the text colour on ink buttons.
- **Sheet White**: tables, side sheets, popovers and inputs: anything that holds records.
- **Ruled Line**: every 1px border and row divider. The system's only structural device.
- **Field Edge**: the slightly firmer border of input fields, so editable cells read as editable.
- **Pencil Grey**: secondary text such as column headers, hints, features lists, inactive rows and quiet row actions. Passes AA on both Paper Field and Sheet White.
- **Margin Tint**: hover and selected rows, group header rows, and outline-button hover.

### Tertiary
- **Correction Red**: errors and validation, destructive actions, and (from the folio units) balances due. Nothing else.
- **Overdue Amber** (`--overdue`): a kitchen ticket that has run past its preparation estimate (Unit 5.6). Text and a 1px edge only, never a fill. Nothing else.

### Named Rules
**The One Red Pen Rule.** Colour is a signal, never a decoration. Before adding a hue, name the state it means. If no state is named, the answer is ink or grey.

**The Token-Only Rule.** Colours are defined only as tokens in `src/styles/global.css`. Components use semantic utilities (`bg-card`, `text-muted-foreground`, `border`), never literal hex.

## Typography

**Body Font:** the system sans (`ui-sans-serif, system-ui`)
**Figure Font:** the system monospace (`ui-monospace, SFMono-Regular, Menlo`), applied through the `num` utility

**Character:** a neutral system sans for words, so the UI feels native on every front-desk machine, and a monospace with tabular figures for every number a person compares down a column.

### Hierarchy
- **Headline** (600, 1.5rem): the page title (`h1` in `TitleBar`), once per page.
- **Title** (600, 1rem): section headings such as "Room types" and "Rooms", with the count beside them in Pencil Grey figures.
- **Body** (400, 0.875rem): table cells, form text and messages. The working size of the whole PMS.
- **Label** (500, 0.75rem): column headers, group rows, hints and field errors.
- **Figure** (400, 0.875rem, tabular): room numbers, type codes, counts, prices, dates, folio and invoice numbers. Right-aligned in tables when the column holds quantities.

### Named Rules
**The Column Rule.** Any value a person might compare down a column (number, code, amount or date) is set in `num`. Prose and names never are.

**The Devanagari Rule.** Nepali is a first-class locale. Leave line-height room for stacked forms and conjuncts. Don't fix row heights that would clip Devanagari, and check screenshots in `ne` as well as `en`.

## Layout

Pages sit in a centred `max-w-7xl` column with 12px gutters, on the Paper Field. A page is a short stack: the title bar, then sections 40px apart. Each section is a header row (a Title on the left, actions on the right, wrapping on narrow screens) above one ruled table. Table cells are 12px by 8px. Sheets use 20px padding, with form fields 20px apart and paired fields side by side on a 12px gap.

Responsive behaviour is subtractive: on phones, tables drop secondary columns (`max-sm:hidden`) rather than reflowing into cards, and the side sheet becomes full width. Front-desk work targets 1024px and up; housekeeping views target 360px and up.

## Elevation & Depth

Flat. Hierarchy comes from tone and lines: Sheet White on Paper Field, divided by Ruled Line. The only layer that rises above the page is the side sheet. It sits over a 20% ink scrim and has no shadow; its edge is a ruled line.

### Named Rules
**The Ruled-Not-Raised Rule.** Separate with a 1px Ruled Line, never a shadow and never a card inside a card. If two things need separating, rule a line between them.

## Shapes

Gently rounded rectangles: 6px on controls, tables and badges, from an 8px base radius. Empty states use a dashed Ruled Line on Sheet White, the one place a dashed edge appears, to mark a blank page waiting for its first entry.

## Components

Exact and unhurried: flat controls, crisp focus, instant feedback.

### Buttons
- **Shape:** gently rounded (6px), 36px tall (32px for small).
- **Primary:** Register Ink fill with Paper Field text. One per section header at most: the main way to add a record.
- **Outline:** a Ruled Line border on the page colour, Margin Tint on hover. Used for secondary adds and the Deactivate / Reactivate toggle in a sheet footer.
- **Row action (ghost):** Pencil Grey text that turns to ink on hover or focus, so a column of repeated "Edit" links stays quiet without hiding from keyboard users.
- **Focus:** a 3px ink ring at 50% opacity. Always visible on keyboard focus.

### Inputs / Fields
- **Style:** Sheet White with a Field Edge border and 6px corners, 36px tall. Labels sit above in Body 500, and hints below in Label Pencil Grey.
- **Focus:** the border turns to ink, with the 3px ink ring.
- **Error:** a Correction Red border and a message in Label Correction Red under the field, linked with `aria-describedby`. Client and server errors appear in the same place.
- **Figures:** code, number, count and range fields use `num`.

### Ledger Table (signature)
- **Container:** Sheet White, a 1px Ruled Line border, 6px corners, horizontal scroll if needed.
- **Header row:** Label Pencil Grey, with a Ruled Line under it.
- **Rows:** Body ink, divided by Ruled Lines. Inactive rows turn Pencil Grey with an outline "Inactive" badge. They are never hidden or struck through, because history stays visible.
- **Group rows:** a Margin Tint band in Label weight (`DLX · Deluxe Double · 6 rooms`), as a `colgroup` header.
- **Row header:** the identifying figure (room number) is the row's `th`.

### Side Sheet (signature)
- **Placement:** slides in from the right, 448px wide on desktop and full width on phones, over a 20% ink scrim.
- **Structure:** a title and one-line description at the top, a scrolling form, and a footer bar under a Ruled Line holding the primary action, the toggle and any error.
- **Motion:** the drawer curve `cubic-bezier(0.32, 0.72, 0, 1)`, 300ms to open and 200ms to close. With reduced motion it only fades.

### Availability Grid (signature)
- **Layout:** a ledger table with room types down (code in figures, name beside it, pinned while scrolling sideways) and nights across, 14 at a time, each headed by weekday and day number.
- **Cells:** one tabular figure, the rooms left to sell, right-aligned. An overbooking allowance follows as a small Pencil Grey `+n`. A type with no rooms reads in Pencil Grey.
- **Meaning in colour:** only a night where nothing more can be sold turns Correction Red (The One Red Pen Rule). The business-date column is marked by weight and an underline, not colour.
- **Detail:** the full counts (rooms, sold, out of order, allowance) are in each cell's screen-reader text and tooltip, not on the face of the grid.

### Tape Chart (signature)
- **Layout:** rooms by type down and nights across, in windows of 7, 14 or 31. Columns are at least 7, 4 and 2.75rem wide. The room column (number in figures, housekeeping status in words, Dirty in ink weight) and the night header stay pinned while scrolling. Each type starts with a Margin Tint band giving its room count and any stays without a room. A "No room" lane per type, split into as many lanes as overlaps need, sits above that type's rooms.
- **Bars:** a stay runs from the middle of its arrival night to the middle of its departure day, so back-to-back stays meet on the changeover day. A stay that runs past the window is cut square at the edge. The guest's name comes first; the confirmation number follows only where the name still fits.
- **Status in ink, not hue:**
  - confirmed: Sheet White with a 70% ink edge;
  - in house: Register Ink fill;
  - checked out or ended: a Ruled Line edge with Pencil Grey text;
  - no room yet: a dashed ink edge;
  - out of order: hatched in Ruled Line grey;
  - out of service: a dashed Pencil Grey line under the row, because it only flags the room.

  None of these is an error, so none is coloured (The One Red Pen Rule).
- **Business date:** marked by weight and an underline in the header, and a Margin Tint column down the rows.
- **Moving and resizing:** a bar drags up and down only, because rooms change and nights don't. It keeps its ink focus ring with no lift or shadow. The row under it takes Margin Tint when the stay fits there; when it doesn't, it takes a Correction Red hairline and a 5% red wash, since a refused drop is an error. A dropped bar shows in its new place at once at 70% opacity until the server confirms, and a refusal puts it back with the reason in red above the chart. A confirmed stay's ends have 8px resize handles; the new dates are re-quoted in the side sheet before saving. Every drag has a keyboard equivalent (Alt+arrows).
- **Keyboard and detail:** the chart has one tab stop; arrow keys move between bars like spreadsheet cells. Enter opens a ruled popover (no shadow, no motion) with dual dates and a link to the reservation, and Escape returns focus to the bar. A List view shows the same data as a ledger table.

### Editable Grid Cell
- **At rest:** the Availability Grid's figure, right-aligned in `num`, as a full-cell button. A night without a value reads as a Pencil Grey dash. Restriction marks ("min 2 · CTA") sit under the figure in Label Pencil Grey; cells align to the top so a row's figures share one line.
- **Editing:** click, Enter or F2 turns the cell into a small input with a ring in ink, with its text selected. Enter or leaving the cell saves; Escape cancels and puts focus back on the cell. Arrow keys move between cells, like a spreadsheet. No animation.
- **Errors:** the input takes a Correction Red border, and the message appears under it in Label Correction Red until it is fixed or cancelled.
- **Saved:** the new figure shows at once. The save is announced in a screen-reader status, without a visible line that would move the grid under the cursor.

### Status Line
A single always-present `role=status` line above the page content confirms what just happened ("12 rooms added."). It takes no space while empty, and it is never a toast that slides in.

## Do's and Don'ts

### Do:
- **Do** set every room number, code, amount, date and document number in the `num` utility (tabular monospace).
- **Do** separate surfaces with 1px Ruled Lines (#e4e4e7) and keep tables at Sheet White on the Paper Field.
- **Do** create and edit records in the right-hand side sheet, keeping the ledger in view.
- **Do** deactivate rather than delete, and show inactive records in Pencil Grey with an "Inactive" badge.
- **Do** write empty states that teach the first step ("Add a range like 101–120 in one step").
- **Do** show every message in the user's language; never surface English server text in `ne`.

### Don't:
- **Don't** use shadows, gradients or nested cards on staff screens.
- **Don't** introduce a hue without naming the state it means (The One Red Pen Rule).
- **Don't** put kicker or eyebrow labels above headings.
- **Don't** animate keyboard-triggered actions or add decorative motion; the side sheet is the only moving surface.
- **Don't** use modal dialogs for routine create and edit; confirm only actions that can't be undone.
- **Don't** reflow tables into cards on mobile; hide secondary columns instead.
