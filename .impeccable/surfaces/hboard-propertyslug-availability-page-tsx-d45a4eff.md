---
version: 1
slug: "hboard-propertyslug-availability-page-tsx-d45a4eff"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/availability/page.tsx"
related_targets: []
---

Mode: Operate.
Surface: Availability search (Unit 1.5, FR-4.5), `/dashboard/[propertySlug]/availability`. The panel itself (`AvailabilityPanel`) is reused by the booking form in Unit 2.2, so it takes its search and an optional `onSelect` from the host.
Users: front-desk agents quoting a guest at the counter or on the phone; revenue managers checking what sells. Desktop or tablet, keyboard-first.
Job: arrival, departure, adults, children → for each room type, rooms left and, per rate plan, the stay total (and average per night) or the reason it can't be sold. Seconds matter: the answer must be readable in one glance down a column.
Layout: one compact search row (dates with BS hints, guest counts, Search). Results: one ruled table, room types as group rows (code, name, "3 left" or "Sold out"), plan rows under them (code, name, meal plan, total in `num`, per-night, or the reason in Pencil Grey). A plan's night-by-night breakdown and tax lines open in a disclosure on the row.
Colour: Correction Red only for "Sold out". Restriction reasons stay neutral (they are information, not errors). Overbooking is stated in words.
States: no search errors → results; invalid search → field errors, no results; past or beyond horizon → message; no room types or no plans → empty state with links to Rooms and Rate plans.
