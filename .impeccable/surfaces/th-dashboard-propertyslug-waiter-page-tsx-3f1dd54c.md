---
version: 1
slug: "th-dashboard-propertyslug-waiter-page-tsx-3f1dd54c"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/waiter/page.tsx"
related_targets: ["src/features/restaurant/components/WaiterList.tsx"]
---

Waiter screen (/dashboard/[propertySlug]/waiter, Unit 5.7, PRD FR-20.6/20.7). Operate mode, phone first (390 px; a single 36rem column centred on wider screens). The waiter checks it between trips with one hand, so each order reads at a glance and the one action is a full-width thumb target.

- **Who:**
  - waiters, the front office manager and the general manager deliver (`kot.deliver`; the nav link shows for them);
  - anyone with `kot.read` can open it read-only, without the button.
- **Layout:**
  - Title bar "Waiter". Then "Ready for pickup" with its count in `num` and, on the right, an outline "Turn on sound" button with `aria-pressed`.
  - One muted line before the first tap: delivering bills the guest's folio with service charge and VAT. Delivery can't be undone from this screen, so this sits above the button, not below the list.
  - Orders the kitchen marked ready, longest waiting first.
- **Order card** (Sheet White, 1px Ruled Line, radius md, no shadow):
  - "Room 204" in `num`, 2xl semibold: the room is what the waiter walks to. Under it "KOT 7", the guest's name, and an ink "New" tag.
  - On the right, "Ready 6 min" in muted `num`.
  - Dish lines "2 × Chicken momo" at base size, then the order note under a hairline.
  - A full-width primary "Delivered to room 204" (size lg). While it works it reads "Billing…" and is disabled.
- **Results:** a bordered status line "KOT 7 delivered and billed to room 204." A red line when it fails: night audit running (try after the day closes), already delivered by someone else, or the order changed since the list loaded. The list refreshes either way.
- **Live:** shares the kitchen display's hook: 5 s refresh, a two-tone chime for new orders once sound is on, a ring and "New" tag, and "(1)" in the tab title until the screen is touched.
- **No colour** beyond red errors. Nepali: Devanagari digits in KOT numbers, minutes and counts; room numbers stay as printed on the doors.
