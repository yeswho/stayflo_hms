---
version: 1
slug: "dashboard-propertyslug-inventory-page-tsx-e4bcbc22"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/inventory/page.tsx"
related_targets: []
---

# Inventory (property workspace)

Scope: `/dashboard/[propertySlug]/inventory`. Mode: Operate.
Audience and job: the GM or revenue manager checks how many rooms of each type are still sellable over the coming weeks and allows overbooking on busy nights. Front desk and other roles with rates.read see the same grid read-only.
Constraints: DESIGN.md (The Front-Desk Ledger); en/ne; shadcn primitives; past nights can't change; the horizon is 730 nights from the business date.

## Direction contract

THESIS: Availability as a ruled ledger of numbers, room types down and nights across. It refuses the category default of a colourful heat-map calendar.
OWN-WORLD: DESIGN.md Front-Desk Ledger: Paper Field, Sheet White table, Ruled Lines, Register Ink figures in tabular monospace. Colour only for meaning: a night with nothing left reads in Correction Red; everything else is ink or grey.
STORY: The revenue manager scans the next two weeks, steps forward by 14 nights, spots a sold-out weekend, and allows two extra Deluxe bookings for it in the side sheet. Front desk reads the same grid.
FIRST VIEWPORT: Title row; a toolbar with the visible date range, previous/next/today, and [Set overbooking]. Below it one table: room type code and name per row, 14 night columns headed weekday + date, each cell the number of rooms left with "+n" when overbooking is allowed.
FORM: rooms-left grid, user's pick 1 of 3. seed: none (pinned) "Rooms left".
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
