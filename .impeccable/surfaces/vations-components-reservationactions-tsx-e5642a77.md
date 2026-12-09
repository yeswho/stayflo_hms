---
version: 1
slug: "vations-components-reservationactions-tsx-e5642a77"
primary_target: "src/features/reservations/components/ReservationActions.tsx"
related_targets: []
---

Mode: Operate.
Surface: Reservation changes (Unit 2.3, FR-6.3–6.5) on `/dashboard/[propertySlug]/reservations/[id]`: an action row (Modify, Mark no-show, Cancel reservation) above the reservation, each opening a side sheet.
Users: front desk (modify, cancel), front office manager (also override and waive fees, no-show), often while on the phone with the guest.
Modify sheet: dates, occupancy, room type, plan, guarantee, special requests, optional override. "Review" fetches a before/after table of nightly prices with totals; Save is enabled only after a successful review, and any edit clears it. Sold-out nights are named.
Cancel / no-show sheets: the policy in words, the fee in `num`, a reason (cancel), a waive checkbox for managers; the confirm button is destructive red, with "Keep reservation" beside it. Irreversible, so it is the one place the page asks to confirm.
Colour: neutral; Correction Red for the destructive confirm and for errors only.
States: stale version (explain, ask to reload), sold out, restricted, past arrival, success line in the page's status row, cancelled/no-show reservations show the date, reason and fee and no actions.
