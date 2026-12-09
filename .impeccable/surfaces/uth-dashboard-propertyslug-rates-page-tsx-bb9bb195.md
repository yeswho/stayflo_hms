---
version: 1
slug: "uth-dashboard-propertyslug-rates-page-tsx-bb9bb195"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/rates/page.tsx"
related_targets: []
---

# Rate grid (property workspace)

Scope: `/dashboard/[propertySlug]/rates`. Mode: Operate.
Audience and job: the revenue manager or GM prices the coming weeks: picks a rate plan, scans room types × nights, fixes a single night inline, and sets a season or weekend uplift in bulk (date range + weekdays, set or adjust). Sets restrictions such as minimum stay 2 on Saturdays, closed to arrival or stop-sell. Front desk and others with rates.read see the same grid read-only.
Constraints: DESIGN.md (The Front-Desk Ledger); en/ne; shadcn primitives; only base plans hold prices (derived plans are computed and read-only); past nights can't change; horizon 730 nights; amounts in the property currency.

## Direction contract

THESIS: Prices as a ruled ledger of figures, room types down and nights across, exactly like the inventory grid, so the two pages read as one instrument. Editing happens in place, in the cell, like a spreadsheet; bulk work happens in the side sheet. It refuses the category default of a colour-banded calendar with price chips.
OWN-WORLD: DESIGN.md Front-Desk Ledger: Sheet White table, Ruled Lines, Register Ink figures in `num`, Pencil Grey restriction marks under the figure. Colour only for meaning: a stop-sell night reads in Correction Red; a night without a price reads as a grey dash.
STORY: The revenue manager opens BAR, sees Saturday empty for DLX, clicks the cell, types 6500, Enter. Then opens "Edit prices", chooses Fri + Sat for the next three months, adjusts +15 %. Switches to NREF and sees the computed prices follow.
FIRST VIEWPORT: Title row; toolbar with plan select, the visible range with previous/today/next and 14/30 nights, [Edit restrictions] [Edit prices]. Below, one table: room type rows, night columns headed weekday + day, each cell the price (grouped, no currency) with restriction marks beneath.
FORM: availability-grid sibling with inline cell editing; seed: none (pinned).
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md updated with the editable cell pattern.
