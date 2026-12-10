---
version: 1
slug: "h-dashboard-propertyslug-kitchen-page-tsx-ff2e5d00"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/kitchen/page.tsx"
related_targets: []
---

Kitchen display (/dashboard/[propertySlug]/kitchen, Unit 5.6, PRD FR-20.5). Operate mode, for a wall-mounted tablet or a laptop in the kitchen (1024–1280 px; stacks to one column on a phone). The cooks read it from a step away with busy hands, so tickets are large, and touch and keyboard both work.

- **Who:**
  - kitchen staff (`kot.prepare`, `kot.cancel`);
  - managers (the general manager moves tickets; the front office manager can only cancel);
  - waiters, front desk, night auditors and read-only users watch it read-only (`kot.read`).
- **Layout:**
  - Title bar "Kitchen". Under it, a muted shortcut line (wide screens only) and, on the right, an outline "Turn on sound" button with `aria-pressed` (browsers need a tap before audio).
  - Three lanes, "New", "Preparing" and "Ready for pickup", each with its count in `num`. Oldest ticket first.
- **Ticket** (Sheet White, 1px Ruled Line, radius md, no shadow):
  - "KOT 14 · Room 204" in `num`, large and semibold. On the right, the elapsed minutes "26 min of 20" in `num`.
  - The guest's name (muted), a "Guest QR" outline tag for guest orders, and an ink "New" tag for tickets that arrived since anyone last touched the board.
  - Dish lines "2 × Chicken momo", one size larger on wide screens, with the dish's note under it in medium weight. Then the order note.
  - Actions: a primary "Start" (new) or "Ready" (preparing), and a ghost "Cancel" on the right. The ready lane says "Waiting for the waiter" (delivery is Unit 5.7).
- **Late:** past the order's estimate (the slowest dish's prep time), the time and a "Past its estimate" line turn Overdue Amber, and so does the ticket's 1px edge. Never a fill. This is the only colour besides red errors.
- **Cancel:** inline in the ticket. "Why cancel KOT 5?" with a focused input (at least 3 characters), then a destructive "Cancel order" and a ghost "Keep". Escape keeps the ticket.
- **Live:**
  - Refreshes every 5 s.
  - A new ticket chimes twice (if sound is on), shows "New", and puts "(1)" in the tab title. Touching or typing on the board clears it.
  - When another cook moved a ticket first, a red line says so and the board refreshes.
- **Keyboard:** each ticket is focusable with an ink focus ring. Arrows move within and across lanes, Enter moves a ticket on, and C opens cancel.
- **Nepali:** Devanagari digits in KOT numbers, minutes and counts. Room numbers stay as printed on the doors.
