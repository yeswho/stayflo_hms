---
version: 1
slug: "src-app-locale-auth-dashboard-guests-page-tsx"
primary_target: "src/app/[locale]/(auth)/dashboard/guests/page.tsx"
related_targets: []
---

Mode: Operate.
Surface: Guests (Unit 2.1, FR-5.1–5.3), group-level: `/dashboard/guests` (list and search) and `/dashboard/guests/[guestId]` (profile). Shared by every property of the group.
Users: front-desk agents finding or adding a guest while the guest waits at the counter (keyboard-first, seconds matter); managers and accountants looking a guest up. Desktop or tablet.
Job: find a guest by name, phone or email in a few keystrokes; add one without creating a duplicate; read and correct a profile. ID, passport and visa numbers are PII: hidden unless the user has `guest.pii.read`, and even then shown only on an explicit, audited "Show" action.
Layout (list): a search field that is also the GuestPicker (type-ahead suggestions; Enter searches the table), New guest on the right. One ruled table: name (VIP marked in words), phone, email, nationality, company, added. 50 per page with previous/next.
Layout (profile): name as the title, Edit on the right. Ruled definition lists: Contact, Profile, ID documents (numbers as "On file" with a Show button, or "Hidden"), Notes. Stay history: an honest placeholder until reservations exist (Unit 2.2).
Create/edit: the side sheet. Duplicate warning (same email or phone) lists the matching guests as links, with "Create anyway".
Colour: neutral. VIP is a word ("VIP"), not a colour. Correction Red only for errors.
GuestPicker (reused by the booking form in 2.2): combobox with listbox, arrow keys, Enter, Escape; shows name, phone and email to tell namesakes apart.
