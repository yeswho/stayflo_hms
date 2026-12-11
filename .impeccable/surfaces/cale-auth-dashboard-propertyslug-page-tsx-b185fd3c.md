---
version: 1
slug: "cale-auth-dashboard-propertyslug-page-tsx-b185fd3c"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/page.tsx"
related_targets: ["src/features/frontdesk/components/FrontDeskBoard.tsx"]
---

Mode: Operate. The property home (/dashboard/[slug], Unit 2.8, FR-8.1, restyled in the staff UI overhaul): the front desk's command centre for the business date. Titled "Front desk", never the property name (the header already carries it).

- **Stat strip** first: Arrivals (n · "k still to check in"), Departures (n · "k still to check out"), In house (n · "rooms occupied"), Occupancy (% of rooms not out of order · "vacant rooms ready"). One ruled strip of four equal cells, figures in `num`, no colour.
- **Two columns from xl:**
  - the work: Arrivals, Departures and In house, each a Title with its count, then a ruled table (header row on a 40% Margin Tint, rows tint on hover) with fixed columns Room · Guest (name link, VIP tag, confirmation no · type in `num`) · Stay (nights, until date) · action;
  - an 18rem Rooms card: total, a 6px bar split by housekeeping status in Signal Tones, the status × vacant/occupied table with dots, and the out-of-order note (red dot only when a room is out of order).
- **Actions:** one solid button per actionable row (Check in / Check out, with a spinner while rooms load); outline "Assign N rooms" in the Arrivals header. Done states are Status Badges: Checked in (green), Checked out (neutral). A not-ready room on an arrival shows its housekeeping status badge (amber), out of service in red; an overdue departure is Correction Red text.
- **Empty lists** are `EmptyState`s with the section's icon and a sentence on what will appear; arrivals also offer New booking and Walk-in when the user may.
- Check-in and check-out open the same side sheets as the reservation page. Below xl the Rooms card drops under the lists; tables keep a 34rem minimum and scroll sideways.
- Light and dark both checked; Nepali copy fits the strip.
