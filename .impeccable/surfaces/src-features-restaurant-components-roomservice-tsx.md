---
version: 1
slug: "src-features-restaurant-components-roomservice-tsx"
primary_target: "src/features/restaurant/components/RoomService.tsx"
related_targets: []
---

Room-service ordering by staff (Unit 5.4, PRD FR-20.7). Operate mode. A component, not a page: `RoomServiceProvider` holds one right-hand side sheet per page. `RoomServiceButton` opens it from the reservation page's "Room service" panel and from the in-house and departing rows of the front-desk board.

- **Who:** front desk, the front office manager or a waiter taking a phone order from a room. They have the guest on the line, so speed and accuracy matter most.
- **Sheet:**
  - Title "Room service · Room 204" and the guest's name.
  - "Find a dish" search, autofocused, so typing filters straight away.
  - Dishes grouped under sticky muted category headers. Each row shows the name, an outline "Veg" tag and the price in `num`, with a ghost "Add" that becomes a − qty + stepper (outline icon buttons, aria-labels name the dish).
  - A chosen dish gets a one-line "Note for the kitchen" under it.
  - Footer: a one-line order note; "N items" and the subtotal in `num`; the hint "Before service charge and VAT. Billed to the room when delivered."; a full-width primary "Send to kitchen", disabled until something is chosen.
- **After sending:** the sheet closes. A status line reads "KOT 7 for room 204 is with the kitchen."
- **Errors:**
  - A dish that sold out meanwhile is tinted with a "Sold out" mark, and an alert names it.
  - A guest no longer in house gets a plain sentence.
  - The sheet stays open with the choices kept.
- **Reservation panel:** "Room service" heading with the button, then a hairline list, newest first. Each order shows its KOT number (`num`), a status badge (ink-filled while open, outline once delivered or cancelled), "Ordered by the guest" for QR orders, the total on the right, lines as "2 × Masala tea", the note, and the cancel reason. Cancelled orders are muted.
- **Nepali:** Devanagari digits in prices, quantities, counts and KOT numbers. Dish names are the hotel's (English unless the staff menu gains Nepali display).
- **Restraint:** colour only for the sold-out error; no shadows; the sheet is the only moving surface.
