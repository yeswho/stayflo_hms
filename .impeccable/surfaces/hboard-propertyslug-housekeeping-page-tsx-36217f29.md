---
version: 1
slug: "hboard-propertyslug-housekeeping-page-tsx-36217f29"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/housekeeping/page.tsx"
related_targets: []
---

Mode: Operate. Unit 3.1 room status board (/dashboard/[slug]/housekeeping, FR-9.1) for the HK supervisor at a desk (and a front office manager). Native selects filter by floor, status (with counts) and occupancy, with a live "N of M rooms" count. One hairline ledger table: Room (number in tabular figures + type code), Floor, Status in words (Dirty in ink weight, as on the tape chart: status in ink, not hue), Occupancy (Vacant in pencil grey; Due out / Occupied in ink; "Arrival today" under it), Block (out of order / out of service + reason, else a quiet "Block" link to the room-blocks sheet pre-filled), then the moves the status machine allows: forward moves as outline buttons ("Mark clean", "Mark inspected", "Mark pick-up"), "Mark dirty" as a ghost button in its own fixed slot at the right edge. A move shows at once and is confirmed on the status line; a refused move (room changed meanwhile) explains in Correction Red where the room went. Phones: floor and block columns drop, only the first forward move shows.
