# StayFlo HMS — Product Requirements (PRD)

> Companion documents: [ARCHITECTURE.md](./ARCHITECTURE.md) and [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md).
> Status: **Draft v1**. MVP = **Phase 1**. Requirement IDs (`FR-x.y`) are referenced by implementation units.

## 1. Product summary

StayFlo is a cloud Hotel Management System for **hotel groups and independent hotels**, launching in **Nepal**, with **India** and other countries supported through per-property markets (Unit 8.1). One subscription (tenant) covers a group with any number of properties, within its plan limits. The MVP replaces the paper or desktop PMS at the front desk, housekeeping and accounts: reservations, tape chart, check-in/out, folios, payments (Khalti, Fonepay QR, cash, card terminal), VAT invoices, and night audit. It also runs room service: guests order from a QR code in their room, the kitchen works from kitchen order tickets (KOT), and delivered orders are billed to the folio. It also migrates existing data from spreadsheets.

**Success metrics (first 6 months after launch)**

- A new property goes live in ≤ 1 day, including the spreadsheet migration.
- 0 double-booked rooms. 0 unbalanced journal entries. 0 invoice-number gaps. These are checked by automated integrity reports.
- Night audit completes in < 2 minutes for properties of up to 200 rooms.
- Front-desk check-in takes ≤ 90 seconds for a returning guest.

## 2. Personas

| Persona | Context | Primary needs |
|---|---|---|
| **Group owner / admin** | Owns 1–10 hotels. Uses a laptop occasionally. | Set up properties and staff, see group performance, control billing |
| **General manager (GM)** | Runs one property | Full operational control, rate overrides, reports, approvals |
| **Front office manager / front desk agent** | Shift work, desktop or tablet, busy lobby | Fast booking, tape chart, check-in/out, folio and payment handling |
| **Housekeeping supervisor / attendant** | Supervisor on a desktop; attendants on a phone while walking the floors | Room status board, task assignment, one-tap status updates |
| **Accountant / night auditor** | Night shift or back office | Postings, taxes, reversals, night audit, invoices, ledger reports |
| **Revenue manager** | Often group-level | Rate grid, restrictions, overbooking allowance, occupancy reports |
| **Kitchen staff / chef** | Kitchen screen or a wall-mounted tablet, hands busy | New orders announced clearly, what to cook for which room, what is running late |
| **Waiter / F&B service** | On a phone, between the kitchen and the floors | Which orders are ready, where they go, one tap to mark them delivered |
| **StayFlo support agent** | Internal | Tenant lookup, plan changes, failed-job recovery, audited impersonation |

## 3. Roles & permission matrix

Clerk **org admin (OA)** has every permission on every property in the group. Every other role is granted **per property** (`property_member`). Abbreviations: OA org admin, GM general manager, FOM front office manager, FD front desk, HKS HK supervisor, HKA HK attendant, ACC accountant, NA night auditor, RM revenue manager, RO read-only, KIT kitchen staff, WTR waiter, STK storekeeper (Unit 15.4). "own" means only records assigned to the user.

| Permission | OA | GM | FOM | FD | HKS | HKA | ACC | NA | RM | RO | KIT | WTR | STK |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `org.billing.manage` | ✓ | | | | | | | | | | | | |
| `org.branding.manage` (logo, colour, invoice footer) | ✓ | | | | | | | | | | | | |
| `group.reports.read` (consolidated reports across properties) | ✓ | | | | | | | | | | | | |
| `group.fx.manage` (reporting currency, exchange rates) | ✓ | | | | | | | | | | | | |
| `property.settings.manage` | ✓ | ✓ | | | | | | | | | | | |
| `staff.manage` (grants below GM) | ✓ | ✓ | | | | | | | | | | | |
| `import.manage` | ✓ | ✓ | | | | | | | | | | | |
| `inventory.manage` (room types, rooms, event venues) | ✓ | ✓ | | | | | | | | | | | |
| `rates.read` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | ✓ | | | |
| `rates.manage` (grid, restrictions, overbooking) | ✓ | ✓ | | | | | | | ✓ | | | | |
| `guest.read` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | ✓ | | | |
| `guest.manage` | ✓ | ✓ | ✓ | ✓ | | | | | | | | | |
| `guest.pii.read` (ID, passport, visa) | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | | | | |
| `reservation.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ | | | |
| `reservation.create` / `.modify` / `.cancel` | ✓ | ✓ | ✓ | ✓ | | | | | | | | | |
| `reservation.override_rate` | ✓ | ✓ | ✓ | | | | | | | | | | |
| `reservation.overbook` (book an OTA booking past capacity) | ✓ | ✓ | ✓ | | | | | | | | | | |
| `reservation.no_show` | ✓ | ✓ | ✓ | | | | | ✓ | | | | | |
| `group_block.read` (group blocks, their pick-up and deposits) | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | ✓ | | | |
| `group_block.manage` (hold and release a group's rooms, its deposit schedule) | ✓ | ✓ | ✓ | | | | | | ✓ | | | | |
| `event.read` (venues calendar, events, their bills and paperwork) | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | ✓ | | | |
| `event.manage` (book, change, confirm, close and cancel events; discounts up to the property's limit) | ✓ | ✓ | ✓ | ✓ | | | | | | | | | |
| `event.discount` (discounts over the limit, waiving a cancellation fee) | ✓ | ✓ | ✓ | | | | | | | | | | |
| `room.assign` (tape chart moves) | ✓ | ✓ | ✓ | ✓ | | | | | | | | | |
| `frontdesk.checkin` / `.checkout` | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | | | | |
| `hk.read` | ✓ | ✓ | ✓ | ✓ | ✓ | own | | ✓ | | ✓ | | | |
| `hk.update_status` | ✓ | ✓ | ✓ | | ✓ | own | | | | | | | |
| `hk.assign` | ✓ | ✓ | | | ✓ | | | | | | | | |
| `room.block` (out of order/service) | ✓ | ✓ | ✓ | | ✓ | | | | | | | | |
| `maintenance.create` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | | | | | | |
| `maintenance.manage` | ✓ | ✓ | | | ✓ | | | | | | | | |
| `folio.read` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | ✓ | | | |
| `folio.post` / `.transfer` / routing | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | | | | |
| `folio.reverse` | ✓ | ✓ | ✓ | | | | ✓ | | | | | | |
| `folio.settle_with_balance` | ✓ | ✓ | ✓ | | | | | | | | | | |
| `payment.collect` | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | | | | |
| `payment.refund` | ✓ | ✓ | | | | | ✓ | | | | | | |
| `invoice.issue` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | | | | |
| `invoice.credit_note` | ✓ | ✓ | | | | | ✓ | | | | | | |
| `accounting.read` | ✓ | ✓ | | | | | ✓ | ✓ | | ✓ | | | |
| `accounting.manage` (COA, charge codes, taxes) | ✓ | ✓ | | | | | ✓ | | | | | | |
| `payment_provider.manage` | ✓ | ✓ | | | | | ✓ | | | | | | |
| `city_ledger.read` (company accounts, what they owe) | ✓ | ✓ | ✓ | | | | ✓ | ✓ | | ✓ | | | |
| `city_ledger.transfer` (bill a window to a company account) | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | | | | |
| `city_ledger.manage` (accounts, credit limits, statements) | ✓ | ✓ | | | | | ✓ | | | | | | |
| `city_ledger.payment` | ✓ | ✓ | | | | | ✓ | | | | | | |
| `city_ledger.write_off` | ✓ | ✓ | | | | | ✓ | | | | | | |
| `payables.read` (vendors, bills, what the hotel owes) | ✓ | ✓ | | | | | ✓ | ✓ | | ✓ | | | ✓ |
| `payables.manage` (vendors, purchase bills, credit notes) | ✓ | ✓ | | | | | ✓ | | | | | | ✓ |
| `payables.pay` (vendor payments, TDS) | ✓ | ✓ | | | | | ✓ | | | | | | |
| `expense.record` (quick expenses up to the approval limit) | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | | | | |
| `expense.approve` (expenses over the limit, any reversal; the recorder reverses their own on the same business date) | ✓ | ✓ | | | | | ✓ | | | | | | |
| `cash.count` (the day's cash count) | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | | | | |
| `cash.transfer` (cash to and from the bank) | ✓ | ✓ | | | | | ✓ | | | | | | |
| `stores.read` (stock on hand, movements) | ✓ | ✓ | | | | | ✓ | | | ✓ | | | ✓ |
| `stores.manage` (stores, stock items, opening stock) | ✓ | ✓ | | | | | ✓ | | | | | | ✓ |
| `stores.issue` (issues, transfers, waste) | ✓ | ✓ | | | | | | | | | | | ✓ |
| `stores.count` (stock counts) | ✓ | ✓ | | | | | ✓ | | | | | | ✓ |
| `stores.request` (the kitchen asks the stores; Unit 15.5) | ✓ | ✓ | | | | | | | | | ✓ | | |
| `channel.manage` (OTA channel connection, mapping, sync) | ✓ | ✓ | | | | | | | | | | | |
| `night_audit.run` | ✓ | ✓ | | | | | ✓ | ✓ | | | | | |
| `reports.read` | ✓ | ✓ | ✓ | | | | ✓ | ✓ | ✓ | ✓ | | | |
| `menu.read` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | ✓ | ✓ | ✓ | |
| `menu.manage` (categories, items, prices) | ✓ | ✓ | | | | | | | | | | | |
| `menu.availability` (mark sold out) | ✓ | ✓ | ✓ | | | | | | | | ✓ | | |
| `room_qr.manage` (view, print, rotate) | ✓ | ✓ | ✓ | | | | | | | | | | |
| `kot.read` | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | ✓ | ✓ | ✓ | |
| `kot.order` (room-service order for a guest) | ✓ | ✓ | ✓ | ✓ | | | | | | | | ✓ | |
| `kot.prepare` (placed → preparing → ready) | ✓ | ✓ | | | | | | | | | ✓ | | |
| `kot.cancel` (with reason) | ✓ | ✓ | ✓ | | | | | | | | ✓ | | |
| `kot.deliver` (ready → delivered; posts to folio) | ✓ | ✓ | ✓ | | | | | | | | | ✓ | |

**Platform roles** (StayFlo staff, Clerk `publicMetadata.platformRole`):

- `support`: read tenants, the platform audit log, system health and settings; view the DLQ; impersonate with a reason.
- `superadmin`: everything `support` can do, plus change plans, suspend tenants, retry dead jobs, and manage platform settings (storage targets).
- As built: `platform.queue.read`, `platform.tenant.read`, `platform.audit.read`, `platform.settings.read`, `platform.tenant.impersonate` (both roles); `platform.queue.manage`, `platform.tenant.manage`, `platform.settings.manage` (superadmin).
- While impersonating, `payment.refund`, `night_audit.run`, `invoice.credit_note`, `city_ledger.write_off` and `staff.manage` are **blocked**.

## 4. MVP functional requirements (Phase 1)

Acceptance criteria (AC) use Given / When / Then.

### M1 — Tenant onboarding & properties
- **FR-1.1** After sign-up, a user creates or selects an organization (the existing Clerk flow), then lands in an onboarding wizard: property basics (including its country) → room types → rooms → base rate → taxes (the country's defaults).
- **FR-1.2** Org admins create, edit and deactivate properties: name, slug, timezone, currency, address, VAT PAN, check-in/out times, fiscal calendar (`nepal`/`gregorian`), optional night audit auto-run time.
- **FR-1.3** Property creation seeds a chart of accounts, standard charge codes, the market's tax defaults (Nepal: 10% service charge, 13% VAT compound; India: GST as CGST + SGST, 5% on room nights up to ₹7,500 and 18% above, F&B 5%; other countries: none), and the first business date = today in the property timezone.
- **FR-1.4** Users switch between granted properties with a property switcher. The URL carries the property slug.
- AC:
  - *Given* a plan with `max_properties = 1` and an existing property, *when* the admin creates another, *then* the action fails with `LIMIT_REACHED` and an upgrade message.
  - *Given* user A of org X, *when* they open a URL with a property slug from org Y, *then* they get 404 and no data is returned (verified by test).

### M2 — Staff & RBAC
- **FR-2.1** Staff are invited through Clerk organization invitations. After joining, a GM or OA grants per-property roles.
- **FR-2.2** GMs can grant every role except GM. Only an OA can grant GM.
- **FR-2.3** Navigation and buttons hide what the user can't do. Server checks are authoritative.
- **FR-2.4** Every mutation is recorded in an audit log (actor, impersonator, before/after, reason) that GM, OA and ACC can view per entity.
- AC: *Given* a front desk user, *when* they call `payment.refund` directly (crafted request), *then* the response is `FORBIDDEN` and an audit entry is recorded.

### M3 — Room inventory
- **FR-3.1** CRUD for room types (code, name, occupancy limits) and rooms (number, floor, type, features).
- **FR-3.2** The system keeps per-date sellable inventory for 730 days ahead. Adding or removing rooms adjusts future inventory.
- **FR-3.3** Rooms can be blocked out of order (OOO, which removes them from inventory) or out of service (OOS, which keeps them sellable but flags them), for a date range with a reason.
- AC:
  - *Given* a room type fully sold on a date, *when* a user marks one more of its rooms OOO for that date, *then* it is rejected with guidance to move a reservation first.
  - *Given* a room with a future assignment, *when* it is deactivated, *then* it is rejected.

### M4 — Rates & restrictions
- **FR-4.1** Rate plans: code, name, meal plan (EP/CP/MAP/AP), cancellation policy, tax-inclusive flag. Base plans store prices; derived plans compute from a parent (± % or amount).
- **FR-4.2** A rate grid (room type × date) with bulk edit: date range, weekdays, set or adjust amounts.
- **FR-4.3** Restrictions per date (optionally per plan or room type): min/max LOS, closed to arrival (CTA), closed to departure (CTD), stop-sell.
- **FR-4.4** Overbooking allowance per room type and date (default 0).
- **FR-4.5** Availability search: for dates and occupancy, list room types with remaining count and the price per eligible plan, including the tax breakdown.
- AC:
  - *Given* BAR at 10,000 and a derived plan "Corporate −10%", *when* quoting 2 nights, *then* each night is 9,000.
  - *Given* min LOS 2 on an arrival date, *when* quoting 1 night, *then* that plan is shown as restricted with the reason.

### M5 — Guests
- **FR-5.1** Guest profiles are shared across the group's properties: name, contact, nationality, ID document, passport/visa (foreigners), ID scans (up to 4), address, company, VIP flag, notes, consent. Staff must give a first name, a phone number and a nationality; everything else is optional. Imported guests need only a first name.
- **FR-5.2** Search by name, phone, email or confirmation number. Duplicate warning on create (same email or phone).
- **FR-5.3** Stay history across properties.
- AC: *Given* a user without `guest.pii.read`, *when* they view a guest, *then* ID, passport and visa fields are masked.

### M6 — Reservations
- **FR-6.1** Create a reservation: guest (existing or new), room type, rate plan, dates, adults and children, source, special requests, guarantee. Optionally assign a room. One reservation = one room. Multi-room bookings share a `group_code`.
- **FR-6.2** Nightly rates are snapshotted. Overriding a rate requires `reservation.override_rate` and a reason.
- **FR-6.3** Modify dates, room type, plan or occupancy, with re-quote and an availability check.
- **FR-6.4** Cancel with a reason. The cancellation fee follows the plan policy and is posted to the folio.
- **FR-6.5** No-show is set by night audit (per policy) or manually by an authorized user. It releases inventory.
- **FR-6.6** Confirmation numbers are unique per property and human-friendly.
- AC:
  - *Given* 1 room left of type DLX, *when* two agents book it concurrently, *then* exactly one succeeds and the other gets `NO_AVAILABILITY` (concurrency test against real Postgres).
  - *Given* a confirmed reservation, *when* it is cancelled, *then* inventory for every remaining night increases by 1 and any room assignment is released.

### M7 — Tape chart & room assignment
- **FR-7.1** A tape chart shows rooms (grouped by type) × dates (7/14/31-day windows): reservations, blocks, HK status, and an unassigned lane per type.
- **FR-7.2** Drag to assign, move rooms or extend/shorten a stay (with re-quote confirmation). Mid-stay room moves split the assignment.
- **FR-7.3** Auto-assign unassigned arrivals for a date, preferring clean, inspected rooms.
- AC:
  - *Given* room 101 assigned 1–3 Jan, *when* another reservation is dropped on 101 for 2–4 Jan, *then* it is rejected with `ROOM_CONFLICT` and the chart reverts.
  - *Given* a 200-room property, *when* the 31-day view loads, *then* server time is < 300 ms (p95).

### M8 — Front desk
- **FR-8.1** Dashboard: today's arrivals, departures, in-house guests, and room status counts for the property business date.
- **FR-8.2** Check-in: confirm guest details, capture ID (scan upload; scans already saved on the guest's profile are shown, and opening one is audited), record foreign-guest fields (passport, visa, arrived from, next destination), assign or confirm the room (must be clean or inspected unless overridden), collect a deposit (optional), and print the registration card. The registration can be completed after check-in (purpose, arrived from, next destination, the card signed later, more ID scans), audited; a recorded signature stays.
- **FR-8.3** Walk-in: quick create plus check-in in one flow.
- **FR-8.4** Check-out: review folios, settle balances, issue invoices, and mark the room dirty, which creates an HK departure task.
- **FR-8.5** Early check-out and late check-out adjust nights and inventory accordingly. Before an extension is saved, a review shows each extra night's price on the plan next to the current rate (the last night's price) and flags any difference. A user with the rate-override permission can keep the current rate for the extra nights, with a reason. This also covers nights the plan has no price for.
- AC: *Given* a folio with a non-zero balance, *when* a front desk agent checks out, *then* it is blocked unless the user has `folio.settle_with_balance`.

### M9 — Housekeeping & maintenance
- **FR-9.1** Room status board: HK status (clean/dirty/inspected/pickup) × occupancy (vacant/occupied/due out/arrival), with filters by floor and attendant. Marking a room clean or inspected on the board also closes that room's tasks for the day that the move has already covered, and the task lists show them as done on the board. A departure clean stays open while the guest is still in. A room out of order shows that first, with its cleaning status beside it, and isn't counted as clean or inspected.
- **FR-9.2** Daily tasks are generated at night-audit close: departures, stayovers, inspections. The supervisor assigns attendants (manually or by balanced auto-split).
- **FR-9.3** A mobile attendant view lists the attendant's own tasks with one-tap start, done and needs-maintenance.
- **FR-9.4** Maintenance tickets: room or asset, priority, assignee, status. They can optionally block the room OOO. Blocking a room out of order from the room blocks screen can open a ticket at the same time; this is on by default. Rooms out of order without a ticket are listed on the Maintenance page, where staff can open a ticket that takes over the block.
- AC: *Given* an attendant, *when* they open the board, *then* they see only their own assigned rooms.

### M10 — Folios & postings
- **FR-10.1** Every reservation has folio window 1 (guest). Users can add windows (e.g. a company window) with payee name and PAN.
- **FR-10.2** Post charges by charge code (quantity × unit price). Taxes are computed automatically into separate tax lines.
- **FR-10.3** Routing rules send categories or codes to a specific window for a date range.
- **FR-10.4** Transfer postings between windows, or between reservations in the same property.
- **FR-10.5** Reverse a posting with a mandatory reason. The original is never edited or deleted.
- **FR-10.6** House accounts (non-reservation folios) for walk-in sales.
- AC:
  - *Given* a posting from a closed business day, *when* it is reversed, *then* the reversal is dated on the current business date and both are visible.
  - *Given* any posting, *when* an UPDATE is attempted at the DB level, *then* it fails (trigger test).

### M11 — Payments
- **FR-11.1** Record manual payments: cash, card terminal (reference, last 4), bank transfer, other. Foreign-currency cash records the original amount and the FX rate.
- **FR-11.2** Khalti online payment: generate a payment link or QR for the folio balance or a deposit. Confirmation is verified server-side, then posted automatically.
- **FR-11.3** Fonepay dynamic QR shown on screen for the guest to scan. The status is polled or arrives by webhook, then posted.
- **FR-11.4** Refunds, against the original payment (gateway refund where supported) or manual.
- **FR-11.5** Per-property gateway credentials (encrypted), with a test-mode flag.
- AC:
  - *Given* Khalti calls back twice for the same payment, *when* both are processed, *then* exactly one payment posting exists.
  - *Given* a callback with a tampered amount, *when* verification runs, *then* no payment is posted and an alert is logged.

### M12 — Taxes & accounting
- **FR-12.1** Tax codes: percent or fixed (per night, per person), inclusive or exclusive, compound order, validity dates, slabs. Linked to charge codes.
- **FR-12.2** Chart of accounts per property, seeded from a template and editable by an accountant.
- **FR-12.3** Night audit produces balanced journal entries per business date. Reports: trial balance, revenue by charge code, tax summary (VAT and service charge), payments by method.
- AC: *Given* a room at 10,000 with service charge 10% and VAT 13% compound, *when* night audit posts the night, *then* the lines are 10,000 / 1,000 / 1,430.

### M13 — Invoicing (Nepal VAT- and India GST-ready)
- **FR-13.1** Issue an invoice per folio at check-out or on demand. Numbers are gap-free per property, fiscal year and series. The invoice shows seller PAN, buyer name and PAN, AD and BS dates, taxable amount, service charge, VAT and total, plus the amount in words.
- **FR-13.2** Invoices are immutable. Corrections are made by **credit note** referencing the original.
- **FR-13.3** Reprints are counted and shown ("Copy of original — print #n").
- **FR-13.4** PDF generation and download. Optional email to the guest.
- AC: *Given* two invoices issued concurrently, *then* the numbers are consecutive with no gaps or duplicates. *Given* a rolled-back transaction, *then* no number is consumed.

### M14 — Night audit & reports
- **FR-14.1** Pre-check screen: pending arrivals, due-outs not checked out, unbalanced or open house folios, pending payment intents. Each item can be resolved or acknowledged.
- **FR-14.2** Running the audit: no-shows, room and tax postings for in-house nights, journal, statistics, close the day, advance the business date, generate HK tasks. Progress is shown per step.
- **FR-14.3** Optional scheduled auto-run at the property-local time, with the same pre-checks auto-acknowledged and flagged.
- **FR-14.4** Failure handling: the day stays in `auditing`, the failed step is shown, and the user can retry. Steps are idempotent.
- **FR-14.5** Reports (per business date or range, with CSV/XLSX export through a background job): in-house list (room, guest, booked by, plan, the night's rate, days to check-out, balance due), occupancy/ADR/RevPAR, arrivals and departures, payments by method, tax summary, trial balance, audit log extract. The night audit makes one **night audit report** per closed day: a workbook with the day's figures, the in-house list and revenue by charge code, then payments and tax (ARCHITECTURE ADR-041; replaces the daily revenue report).
- AC:
  - *Given* the worker crashes during step 2, *when* the audit is retried, *then* no night is double-posted.
  - *Given* a closed day, *when* someone tries to post on it, *then* the DB rejects it.

### M15 — Data migration engine
- **FR-15.1** Import rooms (with room types), guests, future reservations, and menu items (with menu categories) from CSV or XLSX (≤ 50k rows, ≤ 20 MB).
- **FR-15.2** Column mapping UI with auto-suggest, saved templates per org, and transforms (date formats including BS → AD, phone normalization, name splitting).
- **FR-15.3** Staging validation with per-row errors and a downloadable error file. Dry-run shows what will be created, plus conflicts (no availability, duplicate guest).
- **FR-15.4** Commit in background chunks with live progress. Partial failures are listed per row.
- **FR-15.5** Rollback an entire batch while none of its rows have been referenced since. Otherwise rollback is blocked with a report.
- AC:
  - *Given* an imported reservation that has since been checked in, *when* the batch rollback is requested, *then* it is blocked and lists that reservation.
  - *Given* an imported menu item that is on any kitchen order, *when* the batch rollback is requested, *then* it is blocked and lists that item.
  - *Given* a menu file with the price `450.50` for an NPR property, *when* it is committed, *then* the item's price is `45050` minor units.

### M16 — SaaS plans & billing
- **FR-16.1** Plans: Starter, Professional, Group, with limits (properties, rooms) and feature flags.
- **FR-16.2** Subscription status (trialing, active, past_due, cancelled) is managed by super-admin in MVP. Payment is collected off-platform (bank, Fonepay). Suspension is the organization's own status (FR-17.2), so a group is suspended regardless of its subscription.
- **FR-16.3** Tenant billing page shows plan, usage against limits, and status. Suspended tenants are read-only.
- AC: *Given* a suspended tenant, *when* any mutation is attempted, *then* it fails with `TENANT_SUSPENDED`. Reads keep working.

### M17 — Super-admin support desk
- **FR-17.1** Tenant list and search, tenant detail (properties, users, plan, usage, recent errors).
- **FR-17.2** Change a plan, extend a trial, suspend or reactivate, all audit-logged. Suspension takes a reason; a superadmin can also re-sync a tenant's members from Clerk.
- **FR-17.5** User search across tenants (name, email, user id) with each person's groups and property roles, and a platform audit log filtered by tenant, actor, action, outcome, actor type and date.
- **FR-17.3** Job dashboard: dead jobs with payload and error, and a retry button.
- **FR-17.4** Impersonate a tenant user through Clerk, with a required reason. A persistent banner shows during impersonation.

### M18 — Localization & markets
- **FR-18.1** UI in English and Nepali (language switcher, persisted per user).
- **FR-18.2** NPR and INR formatting (lakh/crore grouping: `1,00,000`); every other currency in thousands. BS dates shown alongside AD on dashboards, invoices and reports of properties on the Nepal fiscal calendar.
- **FR-18.3** Fiscal year by property: Nepal (Shrawan–Ashadh), April–March (India) or calendar year, for invoice series and reports.
- **FR-18.4** Each property has a country (ISO 3166 alpha-2, fixed at creation). Its market (Nepal, India, other) sets the default currency, timezone, fiscal calendar, seeded taxes, the tax ID's name and format (PAN 9 digits, GSTIN with its check character, other 3–20 characters), and the phone dial code added to local numbers.
- **FR-18.5** Online gateways are offered only for the currencies they take (Khalti and Fonepay: NPR). Cash, card and bank transfer work in every currency.

### M19 — Marketing site
- **FR-19.1** A StayFlo landing page (features, pricing, contact) replaces the boilerplate's demo content, in both locales.

### M20 — Restaurant, menu & kitchen (KOT)
In-room dining for the MVP: a menu per property, ordering by the guest from a QR code in the room or by staff on the guest's behalf, kitchen order tickets, delivery, and billing to the folio. Full POS (outlets, tables, bar tabs, walk-in billing, stock) stays in Phase 3 (§6).

- **FR-20.1** Two property roles: `kitchen_staff` (kitchen / chef) and `waiter` (F&B service). An org admin or GM can grant them (FR-2.2). Delivery posts to the folio as part of `kot.deliver`, the way the night audit posts room charges, so a waiter doesn't need `folio.post`. Their permissions are in the §3 matrix (KIT and WTR columns; the `menu.*`, `room_qr.*` and `kot.*` rows). The existing roles keep every permission they have; `kitchen_staff` and `waiter` get only `menu.*` and `kot.*` grants (no guest, folio, rates or reservation access).
- **FR-20.2** Menu management per property: categories (name, optional Nepali name, sort, active) and items. An item has a name and description (each with an optional Nepali version), a category, a linked charge code of category `fnb` (`FOOD`, `BEV`, `MINIBAR`, … from Unit 4.1), a price in minor units, an average preparation time in minutes, a vegetarian flag, availability (sold out today) and active flags, a sort order, and an optional code. Items and categories are deactivated, never deleted.
- **FR-20.3** Every room has a unique QR code (a random token in a URL) that staff can view, print as a sheet, and rotate. Rotating invalidates the old code at once. Scanning it opens a mobile guest menu in English or Nepali without signing in. It shows active, available items by category with price, vegetarian mark and average waiting time, and says which taxes apply (e.g. "Prices exclude 10% service charge and 13% VAT"). The cart shows an estimated total with taxes.
- **FR-20.4** Guest self-ordering:
  - It is allowed only while the room has a `checked_in` reservation whose stay covers the property's current business date.
  - Before the first order, the guest confirms the primary guest's last name (case- and accent-insensitive). Wrong attempts and orders are rate-limited per room and per network address. After a successful check, the phone stays verified until the stay ends.
  - The guest adds items with quantities and notes, adds an order note, and submits. They then see the order's status, and can cancel it while it is still `placed`.
- **FR-20.5** Every order, from a guest or staff, gets a kitchen order ticket (KOT) number, sequential per property and business date. The kitchen screen lists open orders with room number, guest name, items, quantities, notes, and the time elapsed against the estimated preparation time. It refreshes on its own and announces a new order with a sound and a visual cue. The kitchen moves an order `placed → preparing → ready`, or cancels it with a reason.
- **FR-20.6** The waiter view lists `ready` orders with room and items, announces new ones, and lets the waiter mark an order `delivered`.
- **FR-20.7** Marking an order `delivered` posts it to the reservation's folio in the same transaction: one charge per charge code (e.g. food and beverage separately), through the posting service, so service charge, VAT and routing rules apply. It posts exactly once. Staff can place a room-service order for a checked-in room through the same KOT → kitchen → delivery → folio flow. Cancelled orders post nothing. Check-out is refused while the stay has orders that are neither delivered nor cancelled.
- AC:
  - *Given* a `ready` order, *when* two waiters mark it delivered at the same time, *then* exactly one set of postings exists.
  - *Given* a FOOD item of 1,000 with service charge 10% and VAT 13% compound, *when* the order is delivered, *then* the folio lines are 1,000 / 100 / 143.
  - *Given* a room with no checked-in stay on the business date, *when* its QR code is used to order, *then* the order is refused.
  - *Given* repeated wrong last names from one room, *when* the limit is reached, *then* further attempts are refused for a while, and each attempt is recorded.
  - *Given* a rotated QR code, *when* the old code is scanned, *then* the menu does not open.
  - *Given* two orders submitted concurrently at one property, *then* their KOT numbers are distinct and consecutive.

## 5. Non-functional requirements

| Area | Requirement |
|---|---|
| Tenant isolation | Cross-tenant access is impossible through any UI, action or job. It is enforced by app scoping + RLS and covered by automated tests per table. |
| Data integrity | DB-enforced: no overlapping room assignments, no oversell beyond allowance, immutable ledger, balanced journal, gap-free invoices (ARCHITECTURE §6.4). |
| Performance | p95 server time: page RSC < 500 ms, action < 400 ms, tape chart (200 × 31) < 300 ms, availability search < 200 ms. Night audit for 200 in-house rooms < 60 s. |
| OTA sync latency | A change in StayFlo reaches the channel-manager partner within 60 s at p95 (10 s debounce + queue + push), within the partner's rate limit. |
| Availability | 99.5% monthly for the app during MVP. The worker can be down ≤ 15 min without data loss (the outbox buffers). |
| Backup / DR | Managed Postgres point-in-time restore (7-day minimum; provider per ARCHITECTURE ADR-028), RPO ≤ 5 min, RTO ≤ 4 h. Quarterly restore drill. |
| Security | OWASP ASVS L2 targets. Webhook signature and lookup verification. Encrypted provider secrets. PII access gated and logged. Impersonation audited. Public guest ordering (FR-20.4) is rate-limited and audited, and exposes no guest data beyond the room's own order. |
| Accessibility | WCAG 2.1 AA for core flows (booking, check-in/out, folio, HK mobile). Keyboard-operable tape chart, with a list alternative. |
| Devices | Front desk on desktop and tablet (≥ 1024 px). HK attendant, waiter and the guest QR menu on mobile (≥ 360 px). Kitchen screen on a tablet or desktop (≥ 768 px). Latest two versions of Chrome, Edge, Safari and Firefox. |
| i18n | Every UI string is in `en.json` and `ne.json`. `check:i18n` passes in CI. |
| Observability | Every request and job has structured logs with tenant context. Errors go to Sentry with org/property tags. Job failures alert. |
| Auditability | Every mutation is in `audit_log`, retained ≥ 7 years for finance entities (IRD), and readable through reports. |
| Data retention | Guest PII deletion on request, anonymizing the guest while keeping financial records (Phase 2 tooling; MVP manual via support). |

## 6. Phase 2 and Phase 3 backlog

### Phase 2 — Distribution, compliance, finance depth
- **Direct booking site (Domain 7):** 3–5 Next.js hotel templates configured through structured JSON (branding, content, gallery, amenities), served at `[slug].stayflo.com` through middleware host rewrite. Live availability and booking with the same quote and reservation services, plus online payment. Hooks for custom domains + auto-SSL (Vercel domains API) and SEO.
  - **FR-22.1** A property builds its website without code, at Settings → Website: it chooses one of three templates (Classic, Horizon, Courtyard) and fills a form per section (front page, about, rooms shown, photos, amenities, policies, contact, search-engine title and description), in English and Nepali, with each side falling back to the other when empty. Photos are uploaded to a library, resized into two WebP copies with the camera's location data removed. Rooms come from the live room types. Staff save drafts, preview the draft as guests would see it, publish (the published copy is fixed until the next publish) and unpublish; publish refuses a draft changed since it was loaded. Needs `property.settings.manage`; every save, publish and photo change is audited. *(Unit 10.1)*
  - **FR-22.2** A published site is served at its own address, `{address}.stayflo.com`. The property chooses the address in the editor; it's unique across all hotels, 3–40 lowercase letters, digits and hyphens, never a reserved word (www, admin, app and others). A site can't be published without one, and changing it moves the live site at once. Guests search dates and guests on the site and see live prices from the same quote as the staff booking page, only for rate plans marked "Sell on the hotel website", with each room's sellable plans and totals, or why it can't be sold. Searches are limited per connection (20 a minute). Each site has its own title and description, canonical and language links, OpenGraph image, sitemap, robots file and schema.org `Hotel` and `Offer` data. Other hosts, unknown addresses and unpublished sites answer 404. *(Unit 10.2)*
  - **FR-22.3** Guests book on the site with no account: from a price they open a checkout that prices the stay again (with taxes and the plan's cancellation policy in one sentence), give their name, email, phone and any requests, choose how to pay and accept the price and policy. Paying online (Khalti or Fonepay for NPR, when the property has the gateway set up) holds the room for 15 minutes; the room is sold at once, so the OTAs see it. The payment confirms the booking; an unpaid hold is released and the room goes back on sale; a payment that arrives after the release books the same nights again if they are still free, otherwise it is refunded. When the property allows it, guests can book now and pay at the hotel, confirmed at once. Bookings are reservations with source `direct`. Guests get a confirmation, a change notice and a cancellation notice by email in the language they booked in, each sent once, with a signed link to their booking's page, where they see the booking, finish or retry a payment, and cancel within the plan's policy (what they paid beyond the fee is refunded through the gateway; a refund the gateway can't make is emailed to the general managers). Checkouts are limited per connection (10 in 10 minutes). Settings → Website → Online booking shows the ready gateways and turns pay at the hotel on or off. *(Unit 10.3)*
  - **FR-22.4** A property can serve its site on a domain it owns, at Settings → Website → Custom domain: it enters the domain (e.g. `www.yourhotel.com`) and is shown the DNS records to set, an ownership TXT record and the record that points the name at the site. StayFlo checks them by itself, every minute at first and then less often, for 72 hours; once the hotel's ownership record is found and the hosting provider serves the name with HTTPS, the domain is connected, and the subdomain sends guests to it (permanently, path kept), as do the links in emails and search-engine data. A domain not ready in time, already connected to another hotel's site, or refused by the provider is marked not connected with the reason; staff can check again or remove it. One domain per site; another hotel can't keep a domain from a hotel that proves it owns it. Removing it serves the site on its subdomain again at once. Needs `property.settings.manage`; adding, checking again, removing, connecting and failing are audited. *(Unit 10.4)*
- **OTA channel manager:** 2-way ARI push and reservation pull through an aggregator (e.g. Channex, STAAH or SiteMinder; decided in Unit 9.1, ADR-030). Mapping of room types and plans. Sync queues are built on the outbox. **Phase 2 priority**, planned as Units 9.1–9.5.
  - **FR-21.1** A property connects to the channel-manager partner (Channex, ADR-030) with its partner property ID and API key, in sandbox or live. StayFlo checks both with the partner before saving, refuses a partner property in another currency, stores the key encrypted and write-only, can check the connection again on demand, and can disconnect it (the key is deleted; history stays). Permission `channel.manage`. *(Unit 9.1)*
  - **FR-21.2** The property maps the partner's rooms and rates to its room types and rate plans: each channel rate gets a plan, the number of guests its price is for, and a markup (−50 % to +100 %) on the StayFlo price to cover commission. Mappings that can't be priced or would offer the same rooms twice are refused; rooms and rates the partner removes stay visible as broken. Syncing starts only with at least one mapped rate, and can be paused. *(Unit 9.2)*
  - **FR-21.3** While syncing, every change to what the hotel sells (bookings, cancellations, blocks, inventory, prices, restrictions, rate plans) is pushed to the partner for the next 365 nights: availability without the overbooking allowance, the price per mapped rate and occupancy with its markup, restrictions, and the rate closed when it can't be sold or syncing is paused. Repeated changes to a night are sent once. The property can send everything again on demand, and the system does nightly. The last push, what is waiting and anything the partner refused show on the connection. *(Unit 9.3)*
  - **FR-21.4** New, changed and cancelled OTA bookings arrive from the partner by themselves (a webhook, with a poll every 2 minutes as the safety net) and become StayFlo reservations with source OTA, the OTA's booking code and its nightly prices: one reservation per booked room, the guest matched by email or phone or created, a prepaid booking billed to the OTA on its own folio window. Each revision is stored once, encrypted, and acknowledged to the partner; revisions apply in order, the latest stating the whole booking. Changes and cancellations follow the OTA; a cancellation waives the property's fee. Rate restrictions don't refuse an OTA booking (the OTA already sold it); capacity and occupancy do. *(Unit 9.4)*
  - **FR-21.5** An OTA booking that doesn't fit (sold out, an unmapped room or rate, too many guests, a switched-off plan or room type, a past arrival, another currency, an unreadable message) never oversells: nothing is booked and it waits in an "OTA bookings" queue with its reason, counted on the front desk. Staff try again, book it as another room type at the OTA's price, overbook it on purpose with a reason (`reservation.overbook`, which raises the overbooking allowance for those nights), or decline it with a reason and contact the OTA. The guest's contact from the OTA shows only to `guest.pii.read`, audited. The reservation page shows the OTA, its code and every change the OTA sent. *(Unit 9.4)*
  - **FR-21.6** Settings → Channels shows each connection's health at a glance: the last good push, when bookings were last read, items refused and pushes failed in the last 24 hours (opening the sync log filtered to problems), OTA bookings waiting, and since when a failing connection has failed. A connection failing for over 15 minutes, or an OTA booking waiting for over 30, alerts the property's general managers on the front desk (and by notification, delivered by email from Unit 10.3) and the platform team in `/admin`. Two reports, exportable to CSV: production by channel (room nights, revenue, ADR, commission and net per source and OTA over stay dates) and channel reconciliation (each OTA booking arriving in a range against StayFlo's reservations, flagging missing, cancelled on one side only, price differences and OTA bookings no channel sent). The tape chart shows each OTA booking's channel and code, and filters by source. *(Unit 9.5)*
- **IRD CBMS real-time sync** of invoices and credit notes, plus the certification report pack.
  - **FR-23.1** A property in Nepal sends every invoice and credit note to IRD's CBMS as it's issued, with the CBMS login IRD gave it (Settings → IRD (CBMS), stored encrypted and never shown again). A document IRD can't be reached for is tried again by itself for about a day; one IRD refuses (a wrong login, invalid details, a credit note whose bill IRD doesn't have), or that can't be sent (no login, no PAN), waits with its reason. The IRD page lists the documents not in CBMS with why and when they were last tried, and sends one or all again; saving the login sends again everything that waited for it. Each invoice shows whether it is in CBMS. A credit note goes after its invoice. Properties outside Nepal never send. The certification pack is four Nepal-only reports, exportable to CSV and Excel: the sales register, IRD's materialized view, the audit trail and the documents not in CBMS. Saving the login needs `property.settings.manage`, sending again `invoice.issue`; both, and each document reaching or failing CBMS, are audited. *(Unit 11.1)*
- **City ledger / AR:** company accounts, transfers from folios, statements, aging.
  - **FR-23.3** A property keeps company and OTA accounts (name, tax ID, credit limit, payment terms, statement email). A stay or house account window billed to an account is invoiced to the company and moves to the city ledger at check-out (or at once), refused over the credit limit; a prepaid OTA booking bills its OTA's account by itself. Accounts receive payments (to their oldest items first, never more than they owe, a bank payment with its reference) and write-offs to an expense account with a reason. Each account shows what it owes by age (0–30, 31–60, 61–90, over 90 days) and what is overdue, prints a statement and emails it as a PDF; the `ar_aging` report gives the aging on any date. Billing needs `city_ledger.transfer`, accounts and statements `city_ledger.manage`, payments `city_ledger.payment`, write-offs `city_ledger.write_off`; every change is audited and journaled. *(Unit 11.3)*
- **Multi-currency group consolidation.**
  - **FR-23.4** A group picks a reporting currency and keeps exchange rates per day, entered by hand or fetched daily from Nepal Rastra Bank (a rate entered by hand is never replaced). Group reports show revenue and occupancy for a period converted at its average rates, and the trial balance on its last day (balances at the closing rate, revenue and expenses at each month's average) with a translation difference that balances it; every converted figure shows its rate. A property without a rate is named and left out. No FX revaluation entries (ADR-036). Group reports need `group.reports.read`, rates and settings `group.fx.manage`; both the org admin's, and every change is audited. *(Unit 11.4)*
- **Corporate & travel agent portal (B2B):** negotiated rates, allotments, commissions.
  - **FR-24.2** A company or travel agency account has a partner portal. Staff invite people at the account by email; they sign in with that address (outside the hotel's organization) and see only their own account. Staff choose the rate plans each account books there; a negotiated plan is sold only to the accounts given it, never on the website. A partner searches the account's rates for a stay and books for a guest: confirmed at once when rooms are free and the account is active and within its credit limit (open items plus bookings not billed yet), guaranteed by and billed to the account, and the hotel is notified. A partner cancels the account's own bookings under the plan's cancellation policy, any fee billed to the account. An agency has a commission (a percentage of room revenue before tax): it is billed the full price, the commission is credited on its statement, and when it pays the net the commission is written off to Commissions. The portal shows the account's credit, bookings and what it owes. Inviting, ending access and choosing plans need `city_ledger.manage`; every change is audited, the partner's as a partner. *(Unit 12.2)*
- **Dynamic pricing rules:** occupancy and lead-time based adjustments, with a forecast-driven version later.
  - **FR-24.3** A revenue manager sets rules on a base rate plan: by occupancy (a room type's rooms sold that night, group blocks included, of those it can sell) or by days before the night, for one room type or all, raising or lowering the price by a percentage. Matching rules add up, within the plan's floor and ceiling (how far, in percent, rules may lower or raise its prices). Rules adjust the price staff set, which is kept; a night staff lock keeps their price. A new rule starts off; a preview shows what switching it on or off would change over the next 60 nights. Prices are reworked at once after every rule, limit or price change, and every hour as bookings come in; derived plans and every channel follow. Reading needs `rates.read`, changing `rates.manage`; every automatic change is audited. *(Unit 12.3)*
- **Group blocks / allotments**, deposits schedules.
  - **FR-24.1** Sales holds rooms for a group (a wedding, a tour, a conference): a name, a rate plan (its meals, taxes and cancellation policy), dates of up to 60 nights, a release date before the arrival, a contact, and per room type a nightly group price and the rooms held on each night. Held rooms are off sale at once (ARI pushes the lower availability), never using the overbooking allowance. Named reservations are added to the group (the rooming list) at its price, never more than it holds on a night; cancelling or shortening one gives its nights back to the group. The block can change later, never below what its reservations use. The day after the release date, or when sales releases it, rooms nobody used go back on sale and no more guests can be added; changes to the group's stays then use the hotel's rooms. A group has its own account; a deposit schedule (amounts by due date) is counted against payments on it, earliest first, showing each deposit as paid, part paid, due or overdue, and the contact gets one email reminder 3 days before a deposit is due. Groups need `group_block.read`, holding, changing, releasing and deposits `group_block.manage`, adding a guest `reservation.create`; every change is audited. *(Unit 12.1)*
- **Read replica** for reports. Advanced MIS dashboards and forecasting.
- **Stripe Billing adapter** for StayFlo subscriptions (non-Nepal entity), and Stripe guest payments for non-Nepal tenants.
  - **FR-24.4** A property outside Nepal takes online payments through its own Stripe account (most major currencies, card) or, in India, its own Razorpay account (INR: UPI, card, net banking): Settings → Payments offers only the gateways for the property's currency, stores the keys encrypted, refuses a key of the other mode (test or live) and shows the webhook URL to add at the provider. Staff create a payment link from the folio and website guests pay the same way; the payment posts once, when the provider confirms it, however often its webhook or the guest's browser comes back; a forged webhook changes nothing; refunds go back through the provider. StayFlo bills groups outside Nepal through its own Stripe account: in INR when the group's first property is in India, otherwise in USD, at prices per currency; the owner picks a plan and pays by card on Stripe (a running trial runs to its end first), and changes card, sees invoices or cancels in Stripe's portal; the group's plan, status and period follow Stripe. Groups in Nepal stay on manual NPR billing. Subscribing needs `org.billing.manage`; everything is audited. *(Unit 12.4)*
- **Vehicle details:** which guest owns which vehicle, for security and "whose car is blocking the gate". Parking is free and first come, so there are no parking spots to assign (decided 2026-12-30).
  - **FR-26.1** A reservation has an optional Vehicle details section: up to 5 vehicles, each with a number plate, a type (car, motorbike, jeep/SUV, van, bus, other) and an optional note (colour, where it is usually parked). Staff add them when booking, at check-in, or at any time until check-out. A plate is stored as typed and matched ignoring case, spaces and hyphens; the same plate twice on one stay is refused. Typing 3 or more characters of a plate in the front desk board's plate search finds the stay among the day's arrivals, departures and guests in the house (Devanagari digits match ASCII ones). The front desk's in-house list filters to stays with vehicles and prints a vehicles-in-house sheet (plate, type, note, guest, room, departure) for the security desk. The registration card shows the stay's plates. A checked-out, cancelled or no-show stay drops off the list; its vehicles stay on the reservation as history, and a new booking for the same guest offers their last vehicle (one tap to add, never added by itself). Reading needs `reservation.read`, adding, changing and removing `reservation.modify`; every change is audited. *(Unit 14.1)*
- **Halls & events (banquets):** trainings, meetings, conferences, weddings and parties in the hotel's halls, run by the front desk. Moved up from Phase 3.
  - **FR-27.1** Venues and event bookings. A property keeps venues (halls and meeting rooms, each one whole space: a hall that is sometimes divided is set up as two venues). A new venue starts with what kind of space it is (banquet hall, conference hall, meeting room, outdoor, other); the kind decides which seating layouts the form asks about first and which equipment it suggests (a meeting room: projector, screen, TV, conference table, whiteboard, video conferencing…), with every layout and suggested item a click away and any other item typed in by name, each with a quantity. A venue has a name (optional Nepali name), a capacity per seating layout (theatre, classroom, U-shape, boardroom, banquet, cocktail; a layout left empty isn't offered), default hire prices for a half day, a full day and an evening, and an active flag; venues are deactivated, never deleted. Anyone who reports maintenance (`maintenance.create`) can report a fault in a venue, about one of its items or the venue itself; the ticket goes to the Maintenance desk (FR-9.4), which names the venue and item, and Settings → Venues shows each venue's faults not fixed yet. An event has a property-sequential number, a name, a type (training, meeting, conference, wedding / reception, party, other), an organiser (an organisation name and its PAN/VAT number, or a city-ledger company account), a contact person (name, phone, email), notes and special requests, and one or more days (up to 30). Each day has an expected, a guaranteed and (after it) an actual headcount, and one or more sessions: a venue, a start and end time (half day, full day and evening presets fill them), a layout, and the hire price from the venue's default for that slot, which staff can change. The type only decides which optional sections of the one event screen open by default (extras for training, meeting and conference; guest list for training and conference; decoration, stage and music for wedding and party); any section can be opened for any type. Status: enquiry → tentative (with an option date) → confirmed → completed, or cancelled / lost (with a reason) from any open status. A session whose venue and time overlap another open event's warns and names the clash; an overlap between two confirmed or completed events is refused, by the database, so a confirm or a change that would cause one fails and names the clash. A guaranteed headcount above the layout's capacity warns. A tentative event past its option date (shown to staff as "Hold until") is marked "Hold ran out" in lists until it is confirmed, held longer, cancelled or lost. Operations → Events shows a venue calendar (venues down the side, days across, events as blocks by status, day and week views) and a list of upcoming and past events, filtered by status and type. *(Unit 14.2)*
  - **FR-27.2** Catering and what an event charges. A menu category is either room service or catering. Catering categories and their items (priced per plate, with the same charge codes, Nepali names and vegetarian mark) are kept with the menu, never show on the guest QR menu or for room-service orders, and are the only items an event meal can use; a set menu or buffet is one catering item whose description lists its dishes. Each event day has meals: a catering item, a serving time and planned plates (starting from the day's guaranteed headcount, editable). An event's charges are its session hire prices, its meals, and lines of three kinds: a per-person package (a name, a price per person per day, the days it covers; for example hall, lunch and two tea breaks), extras (projector, sound, decoration, stage, banners, anything else: a quantity and a price), and other charges; each line has a charge code. A package and separate charges can be combined on one event. People are billed at the higher of guaranteed and actual: a package per day on max(guaranteed, actual), a meal on max(planned plates, plates served). Before the event closes, the event page shows an estimate (each line, service charge, VAT and the total, from the property's tax rules) that changes with the event. While an event is typed, the form shows the same figures line by line (how each is worked out: hire per session, plates × price, people × days × price, quantity × price), with service charge, VAT and the total. The event page prints a quotation for the organiser (the hotel and its tax ID, every charge with quantity and rate, discounts, taxes, total, advance paid and the cancellation terms), printed or saved as a PDF from the browser; it is not a tax invoice. *(Unit 14.3; breakdown and quotation added after Unit 14.4)*
  - **FR-27.3** Discounts, advances, closing and cancelling. A discount is a percentage or an amount on a line or on the whole event, with a reason. The property sets a front desk discount limit (a percentage of the event's charges before tax, default 10 %); `event.manage` gives discounts up to it, a discount that takes the event's total discount over it needs `event.discount`, and the refusal says so. Every event has its own account; advances are payments on it, shown against the estimate, and refunds go through the usual refund. After its last day, staff close the event: actual headcounts (each day's, defaulting to the guaranteed) and plates served are confirmed, and every charge is posted to the event's account at once, on the business date, through the posting service (service charge, VAT, routing); it posts exactly once, then the event is completed and its charges are fixed. The account is then invoiced as any folio (an organisation's PAN on the invoice), settled, or billed to the organiser's city-ledger account. Each event has a free cancellation date (by default a set number of days before its first day, a property setting; editable per event) and a cancellation fee (a percentage of the estimate before tax, or an amount; property default, editable per event). Cancelling on or before that date charges nothing; after it, the fee posts to the event's account, advances are applied to it, and the rest is refunded or kept as the organiser's credit. Waiving the fee needs `event.discount` and a reason. Every change to an event is audited. *(Unit 14.3)*
  - **FR-27.4** The kitchen and the paperwork. The kitchen screen has a Room service / Catering switch that each device remembers; the side not shown displays a count of what is waiting there. The Catering side lists the meals of today's confirmed events by serving time, each labelled as an event order with the event's number and name, the venue, the meal, the item and the plates (for example "EVENT 14 · Everest Hall · Training by NGO X · Lunch 12:30 · 55 plates · Veg lunch buffet"); the kitchen moves a meal pending → preparing → ready → served, entering the plates served (defaulting to the planned ones). A meal posts nothing when served; it is billed when the event closes (FR-27.3). Each event prints an event order sheet for the kitchen and banquet team (per day: sessions, venues, layouts, headcounts, meals with times and plates, extras, decoration and special requests) and, when it has a guest list, an attendance sheet per day (name, organisation and a signature column). The guest list is optional: names, organisation, phone and email, typed in or uploaded from a CSV or Excel file. An event can link to a group block (FR-24.1) for its overnight guests, or start one with the event's dates and contact filled in; each shows the other. Reports gain events by type and status over a period, with headcount and revenue. *(Unit 14.4)*
  - AC:
    - *Given* two confirmed events, *when* the second is changed to overlap the first's session in the same venue, *then* the change is refused and names the first event; *given* a tentative one instead, *then* it is saved with a warning.
    - *Given* a guaranteed headcount of 50, *when* 55 attend, *then* the package and each meal are billed for 55; *when* 40 attend, *then* for 50.
    - *Given* a front desk limit of 10 %, *when* a user with `event.manage` only gives 12 %, *then* it is refused and says a manager is needed; *when* a user with `event.discount` gives it, *then* it is saved with its reason and audited.
    - *Given* an event closed twice at the same time, *then* exactly one set of charges is posted.
    - *Given* an event cancelled after its free cancellation date with an advance of 20,000 and a fee of 15,000, *then* the fee is posted, the advance pays it, and 5,000 is left to refund or keep as credit.
    - *Given* a catering item, *then* it never appears on a guest QR menu, and a room-service item can't be chosen for an event meal.
    - *Given* a meal marked served, *then* nothing is posted until the event closes.
- **Money out: vendors, expenses, cash and stores (FR-28).** Until P15 StayFlo tracked only the money coming in. A hotel also needs what it spends, who it owes, what is in its stores and what the kitchen uses, and the night audit has to show both sides. Moved up from Phase 3 ("Inventory & procurement") on 2027-01-01 after client pitches. StayFlo stays an operational system: payroll, fixed assets and depreciation, and bank reconciliation are still done in the hotel's accounting package (§7).
  - **FR-28.1** Vendors and what the hotel owes them. A property keeps vendors (name, PAN or VAT number in the market's format, VAT registered or not, contact person, phone, email, address, payment terms in days, a default expense category), switched off, never deleted. A purchase bill records a vendor's bill: the vendor's bill number (unique per vendor), its date (shown in AD and BS), the due date from the terms, and lines, each an expense category with a description, quantity and price. A VAT-registered vendor's bill carries its input VAT, suggested from the property's VAT rate and editable to match the paper bill within 1 unit of currency per line; a bill from a vendor who is not registered carries none. A photo or PDF of the bill can be attached. Recording a bill journals it on the business date: Dr each line's expense account and Input VAT, Cr Accounts payable. Payments to a vendor (cash, bank transfer, cheque as bank, or other, with a reference) go to its oldest open bills first, never more than it is owed; a payment can withhold TDS of a type the property keeps (a name, a rate and a liability account, seeded for Nepal and marked for the accountant to confirm), journaled Dr Accounts payable, Cr the method's account and TDS payable. A bill with nothing paid can be cancelled with a reason, which journals the reversal; anything else is corrected by a vendor credit note (an amount against a bill, with a reason), never by editing. Each vendor shows what it is owed by age (0–30, 31–60, 61–90, over 90 days) and what is overdue, and prints a statement; report `ap_aging` gives the ageing on any date, and `purchases` the bills by vendor and category over a period. Reading needs `payables.read`, vendors and bills `payables.manage`, payments `payables.pay`; every change is audited. *(Unit 15.1)*
  - **FR-28.2** Quick expenses. Staff record money spent on the spot (electricity, fuel, a plumber, a taxi, salaries paid in cash): the amount, what it was for (required, such as "Meat for dinner"; the expense's name in lists), an expense category, how it was paid (cash from the drawer, bank, other), who was paid (typed, or a vendor), a note and a photo of the receipt; a VAT bill with the payee's PAN records its input VAT as a purchase bill would. The property sets an approval limit (default NPR 5,000 or the market's equivalent). With `expense.record`, an expense up to the limit is recorded and journaled at once on the business date (Dr the category's account and Input VAT, Cr the method's account); above it, it waits for someone with `expense.approve`, who approves it (journaled then) or rejects it with a reason. An expense is corrected by reversing it with a reason, never by editing: by someone with `expense.approve`, or by whoever recorded it on the same business date. Expense categories (a name, a Nepali name, an expense account, active) are seeded by market from the chart of accounts and edited by `accounting.manage`. Finance → Expenses lists a day's expenses and those waiting for approval, filtered by category, method and who recorded them; report `expenses` gives them by category over a period. A vendor's page lists what was paid to it on the spot (newest first, with the total spent, rejected and reversed ones left out of it), apart from what it is owed. *(Unit 15.2)*
  - **FR-28.3** The cash drawer and money out in the night audit. The property counts its cash once a business date; its first count is an opening count that sets the starting cash. After it, the expected amount is the last count's counted amount plus cash taken (guest, city-ledger and event payments) minus cash refunded, cash expenses and cash vendor payments, plus or minus cash moved to or from the bank (a bank deposit or withdrawal is recorded and journaled between Cash on hand and Bank), all as recorded since the last count. The count is entered by note (1,000, 500, 100, 50, 20, 10, 5 and coins in Nepal; the market's notes elsewhere) or as a total; a difference needs a reason and is journaled to Cash over and short. Night audit pre-checks add expenses waiting for approval and a drawer not counted for the day, both acknowledged with a reason like the others. The night audit report gains Money out: expenses by category, vendor payments by method, the cash position (opening, in, out, banked, expected, counted, difference) and the day's estimated profit (revenue before tax minus the day's expenses and bills), labelled as an estimate. The day's statistics keep money out beside money in. Counting needs `cash.count`, bank deposits `cash.transfer`. *(Unit 15.3)*
  - **FR-28.4** Stores. A property keeps stores (places that hold stock: a main store, a bar, a housekeeping store) and stock items (a name, a Nepali name, a unit such as kg, litre, piece, packet or bottle, an expense category for what it costs when used, a reorder level, active). Quantities are kept to three decimals and values in minor units; each item is valued at its moving average cost per store. A purchase bill line can be a stock item received into a store, which raises its quantity and value (at the price before claimable VAT) and journals Dr Inventory instead of an expense. Stock already there without a vendor's bill (what a store held before StayFlo, or stock given) is taken in as opening stock at a unit cost, journaled Dr Inventory, Cr Owner's equity; cancelling a bill that brought stock in takes it back out at today's average cost, refused once the store holds less than the bill brought. Stock is issued to a department (kitchen, housekeeping, rooms, engineering, events, other) at average cost, journaled Dr the item's expense account, Cr Inventory; moved between stores (no journal); or written off as waste with a reason. Stock a department didn't use is returned to the store it came from: no more than that department took from that store net of earlier returns, valued at the average cost of those issues (the last unit back takes what value is left, so returning everything undoes them exactly), journaled Dr Inventory, Cr the item's expense account; consumption and the night audit's food cost count issues net of returns. A store never goes below zero: an issue of more than is there is refused and says how much there is. A stock count records what is actually there: it lists what the store holds or has held (at 0 once it ran out), and any other item found on its shelves is added from a search; finishing it posts each difference as an adjustment, valued at average cost and journaled, with a reason. Every movement is kept, never edited or deleted; a mistake is a new movement. Stores shows stock on hand and its value, items at or below their reorder level, and each item's movements; reports `stock_on_hand`, `stock_movements` and `consumption` (by department over a period). A new role, storekeeper, manages the stores; reading needs `stores.read`, items and stores `stores.manage`, issues, returns, transfers and waste `stores.issue`, counts `stores.count`. *(Unit 15.4)*
  - **FR-28.5** Kitchen stock and food cost. The kitchen asks the store for what it needs (a requisition: items and quantities, with `stores.request`); the storekeeper issues it in full or in part, which issues the stock to the kitchen, or closes what can't come with a reason; whoever asked can withdraw it before anything is issued; the kitchen sees what is waiting and what came. A menu item can have a recipe (written by whoever edits the menu, `menu.manage`): the stock items and quantities in one portion (or a batch and the portions it makes). Its cost is worked out at today's average costs and shown against its price before tax as a food cost percentage on the menu. For a period, expected use is the recipes times what was sold (room-service items delivered and event plates served) and actual use is what was issued to the kitchen; the food cost report shows both per item and the difference. A sale never moves stock by itself. The night audit report gains the day's food cost (issued to the kitchen) against food revenue. *(Unit 15.5)*
  - **FR-28.6** Event equipment and event costs. Besides the fixed equipment of each venue (FR-27.1), a property keeps pooled equipment that moves between venues (projectors, microphones, chairs, round tables, chafing dishes…), each with the quantity it owns. An event session books pooled equipment by quantity. Sessions at overlapping times that together ask for more than the hotel owns warn while an event is open, and are refused, by the database, once they are confirmed; the refusal names the item, how many are owned and which events have them. An expense or a purchase bill line can belong to an event (decoration, flowers, hired equipment); the event page shows its costs and its margin (charges before tax minus costs), and the events report gains costs and margin. *(Unit 15.6)*
  - AC:
    - *Given* a bill of 10,000 plus 1,300 VAT from a VAT-registered vendor, *then* the journal is Dr the expense 10,000 and Input VAT 1,300, Cr Accounts payable 11,300; *given* a payment of 11,300 with 1.5 % TDS on 10,000, *then* the journal is Dr Accounts payable 11,300, Cr Bank 11,150 and TDS payable 150, and the bill is paid.
    - *Given* a payment larger than the vendor is owed, *then* it is refused.
    - *Given* an approval limit of 5,000, *when* a user with `expense.record` only records 7,000, *then* it waits for approval and nothing is journaled until someone with `expense.approve` approves it.
    - *Given* an opening float of 5,000, cash payments of 20,000, a cash expense of 1,500 and a bank deposit of 15,000, *then* the expected cash is 8,500; *when* 8,400 is counted, *then* a reason is needed and 100 is journaled to Cash over and short.
    - *Given* 10 kg of rice received at 100 and 10 kg at 120, *then* the average cost is 110 a kg; *when* 25 kg is issued from a store holding 20, *then* it is refused and says 20 kg is there.
    - *Given* two confirmed sessions at the same time each booking 2 of the hotel's 3 projectors, *then* the second is refused and names the first event; *given* the second is tentative, *then* it is saved with a warning.
    - *Given* a room-service order delivered, *then* no stock moves; the food cost report counts its recipe as expected use.
- **Day use (daycation) (FR-29).** Guests who use a room during the day and leave before night, booked mostly by phone or as walk-ins. Planned 2027-01-01, after FR-28.
  - **FR-29.1** A day-use stay is a reservation for one date with a time slot (a start and an end time) in an assigned room, priced by a day-use package (for example 3 hours, 6 hours or until 18:00) per room type, with a price for each extra hour. A room can't hold a day-use stay at the same time as another day-use stay or an overnight stay (an overnight stay holds its room from the check-in time on arrival to the check-out time on departure, extended by a late check-out); the database refuses the overlap. A day-use stay that ends after the property's check-in time holds one of that night's rooms of its type until it checks out, so evening arrivals never find their rooms taken. *(Unit 16.1)*
  - **FR-29.2** Day use is booked from the walk-in and the new reservation screens. Its charge posts at check-in on the business date with the day-use charge code (room revenue, with the usual taxes); staying past the slot charges the extra hours at check-out, shown before it is saved; a day-use stay can become an overnight stay, which then takes that night's room and the night's charge comes from the night audit. *(Unit 16.2)*
  - **FR-29.3** The night audit refuses to run while a day-use guest is still checked in, until the stay is checked out or converted. A day-use room becomes dirty at check-out and its cleaning task is made at once, marked as a turnover. The tape chart shows day-use stays as time blocks within the day, and the front desk lists show them among the day's arrivals, departures and guests in the house. Reports count day-use rooms and revenue on their own lines: the revenue is room revenue, but day-use rooms are left out of occupancy and ADR, which are also shown with day use included. Day use is not sold on booking sites or the hotel website. *(Unit 16.3)*

### Phase 3 — Ancillary, workforce, guest experience, platform
- **Full POS** beyond MVP room service (M20): multiple outlets, bar tabs, table management and floor plans, walk-in restaurant billing, minibar stock. Kitchen printers come with the hardware hub.
- Spa & wellness bookings, concierge and transport. (Banquets & events moved to Phase 2, FR-27.)
- **Purchase orders** sent to vendors before goods arrive, and bar and minibar stock with the full POS. (Vendors, expenses, stores and recipe costing moved to Phase 2, FR-28.)
- **Staff HR:** shifts, attendance, payroll (Nepal SSF/tax).
- **Guest CRM & loyalty**, omnichannel messaging (SMS, WhatsApp, email), pre-arrival upsells, digital check-in.
- **Reputation management** (review aggregation and responses).
- **Open API (`/api/v1`) with API keys, webhooks, and a hardware hub** (key cards, POS printers, fiscal printers).
- **Tenant-defined custom roles**, SSO/SAML for large groups, and a white-label custom domain for the PMS.

## 7. Out of scope (all phases unless revisited)

- A drag-and-drop website builder (templates + JSON configuration only).
- An on-premise deployment option.
- Native mobile apps (responsive web only; PWA possible later).
- Full general-ledger accounting replacement. StayFlo exports journals to external accounting (Tally and similar) in Phase 2. Money out (FR-28) records what the hotel spends and owes for the night audit and the owner; payroll, fixed assets and depreciation, and bank reconciliation stay in the accounting package.
