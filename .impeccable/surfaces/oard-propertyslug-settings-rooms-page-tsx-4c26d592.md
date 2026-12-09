---
version: 1
slug: "oard-propertyslug-settings-rooms-page-tsx-4c26d592"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/settings/rooms/page.tsx"
related_targets: []
---

# Rooms settings (property workspace)

Scope: `/dashboard/[propertySlug]/settings/rooms`. Mode: Operate.
Audience and job: the GM or org admin sets up room types and rooms at go-live (10–200 rooms, 3–8 types), mostly by bulk add, then edits occasionally. Front-desk staff and other roles see a read-only view.
Constraints: house visual rules in CLAUDE.md; en/ne; shadcn primitives; no deletes (deactivate only).

## Direction contract

THESIS: The hotel's room list as one calm, dense ledger. It refuses the category default of cards per room type and modal-per-action CRUD.
OWN-WORLD: #FAFAFA page, white surfaces separated by 1px hairlines and no shadows. Ink is #18181B. Codes, room numbers, counts and occupancy are set in tabular monospace. Colour only for state (inactive is muted, errors are destructive).
STORY: The GM sees every type and how many rooms it holds, adds a range of rooms in one step, fixes a room in place, and deactivates rather than deletes. Front desk reads the same list.
FIRST VIEWPORT: Title row with the page heading on the left and the actions [+ Room type] [+ Rooms] on the right. Below it, the room types table (code, name, occupancy, rooms count, actions). Then the rooms table grouped under each type's header row, with type, name and count.
FORM: types-then-grouped-rooms, user's pick 1 of 3. seed: none (pinned) "Types, then rooms grouped by type".
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
