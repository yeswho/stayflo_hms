---
version: 1
slug: "rd-propertyslug-reservations-new-page-tsx-5b2c64bb"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/reservations/new/page.tsx"
related_targets: []
---

Mode: Operate.
Surface: New booking (Unit 2.2, FR-6.1/6.2/6.6), `/dashboard/[propertySlug]/reservations/new`, and the reservation page `/dashboard/[propertySlug]/reservations/[id]`.
Users: front-desk agents booking for a guest on the phone or at the counter; front office managers who may override the rate. Desktop or tablet, keyboard-first. Speed and certainty matter: the agent must see what they are selling, for whom, and at what price before confirming.
Job (booking): dates and guests → pick a room type and plan from the availability panel (reused from Unit 1.5) → pick or add the guest (GuestPicker, Unit 2.1) → source, guarantee, special requests, optional rate override with a reason → Book. Then land on the reservation page with its confirmation number.
Layout (booking): two columns on desktop. Left: the availability panel (search row + results with Select). Right, sticky: Guest, then the booking summary (room type, plan, dates AD and BS, nights, total in `num`) with the details fields and the Book button. One column below 1024 px.
Layout (reservation): confirmation number as the title (`num`), status in words. Ruled definition lists: Stay, Guest, Booking; a nightly price table with the total; folio window 1 with "no charges yet".
Colour: neutral. Correction Red only for errors (sold out at submit, restrictions). Overridden prices are marked in words, not colour.
States: nothing selected (Book disabled with a reason), no guest, sold out at submit (the panel re-searches), restricted, forbidden override, success.
