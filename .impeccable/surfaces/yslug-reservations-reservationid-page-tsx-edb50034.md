---
version: 1
slug: "yslug-reservations-reservationid-page-tsx-edb50034"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/reservations/[reservationId]/page.tsx"
related_targets: []
---

Mode: Operate. Unit 2.7 front desk (FR-8.2–8.5): check-in, walk-in, check-out, departure change, registration card on the reservation page (/dashboard/[slug]/reservations/[id]) and /walk-in.
Primary action row above the reservation's other actions: solid "Check in" (today's confirmed arrival) or "Check out" (in house), plus a plain "Registration card" link. Each action is a side sheet (sm:max-w-md), ink on paper, hairline-ruled sections. The check-in sheet: room list (radio rows, number in tabular figures, HK status as text; a not-ready status in Correction Red because it blocks the action), then guest, travel fields, passport/visa only for a foreign guest and only with PII rights, ID scans, signed-card checkbox. A not-ready room shows a red hairline box with either an override checkbox + reason or the reason it can't be overridden. Registration panel under the reservation view repeats the reservation page's dl rows. The registration card is an A4 print page: hotel header, stay, guest, travel, blank ruled lines for PII the guest writes by hand, two signature lines; app chrome hidden on print; dates AD with BS alongside.
