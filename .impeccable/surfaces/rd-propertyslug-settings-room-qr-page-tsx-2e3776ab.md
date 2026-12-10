---
version: 1
slug: "rd-propertyslug-settings-room-qr-page-tsx-2e3776ab"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/settings/room-qr/page.tsx"
related_targets: []
---

Room QR codes (/dashboard/[propertySlug]/settings/room-qr, Unit 5.3, PRD FR-20.3). Operate mode, staff PMS. GM or front office manager (`room_qr.manage`), at go-live and when a card goes missing.

- **Job:** print one QR card per room, or reprint one, and replace a leaked code.
- **Layout:**
  - Title bar, a room count and "Print all" (primary).
  - Cards in an auto-fill grid (min 14rem): hotel name (muted), room number large in `num`, room type (muted, screen only), the QR (black on white, crisp SVG), and the scan line in English and Nepali.
  - The scan line is always bilingual, whatever the staff member's locale, because the card is for guests.
  - Card footer (screen only): ghost "Print" and "New code".
- **Replace code:** confirmed inside the card, because the printed card stops working:
  - body text "The printed card stops working at once…";
  - a destructive "Replace code" and a ghost "Keep";
  - after it, a status line "Room 101 has a new code. Print it and replace the card in the room."
- **Print:**
  - App chrome, the title bar and card footers are `print:hidden`.
  - Cards print two per row with an ink border, `break-inside-avoid`, and a larger QR.
  - "Print" on one card hides the others for that print and restores them on `afterprint`.
- **Empty:** "Add rooms under Rooms. Each new room gets its code automatically."
- **Restraint:** no colour except the destructive confirm; no shadows.
