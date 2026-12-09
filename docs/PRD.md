# StayFlo HMS — Product Requirements (PRD)

> Companion documents: [ARCHITECTURE.md](./ARCHITECTURE.md) and [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md).
> Status: **Draft v1**. MVP = **Phase 1**. Requirement IDs (`FR-x.y`) are referenced by implementation units.

## 1. Product summary

StayFlo is a cloud Hotel Management System for **hotel groups and independent hotels**, launching in **Nepal**. One subscription (tenant) covers a group with any number of properties, within its plan limits. The MVP replaces the paper or desktop PMS at the front desk, housekeeping and accounts: reservations, tape chart, check-in/out, folios, payments (Khalti, Fonepay QR, cash, card terminal), VAT invoices, and night audit. It also migrates existing data from spreadsheets.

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
| **StayFlo support agent** | Internal | Tenant lookup, plan changes, failed-job recovery, audited impersonation |

## 3. Roles & permission matrix

Clerk **org admin (OA)** has every permission on every property in the group. Every other role is granted **per property** (`property_member`). Abbreviations: OA org admin, GM general manager, FOM front office manager, FD front desk, HKS HK supervisor, HKA HK attendant, ACC accountant, NA night auditor, RM revenue manager, RO read-only. "own" means only records assigned to the user.

| Permission | OA | GM | FOM | FD | HKS | HKA | ACC | NA | RM | RO |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `org.billing.manage` | ✓ | | | | | | | | | |
| `property.settings.manage` | ✓ | ✓ | | | | | | | | |
| `staff.manage` (grants below GM) | ✓ | ✓ | | | | | | | | |
| `import.manage` | ✓ | ✓ | | | | | | | | |
| `inventory.manage` (room types, rooms) | ✓ | ✓ | | | | | | | | |
| `rates.read` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | ✓ |
| `rates.manage` (grid, restrictions, overbooking) | ✓ | ✓ | | | | | | | ✓ | |
| `guest.read` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | ✓ |
| `guest.manage` | ✓ | ✓ | ✓ | ✓ | | | | | | |
| `guest.pii.read` (ID, passport, visa) | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | |
| `reservation.read` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ |
| `reservation.create` / `.modify` / `.cancel` | ✓ | ✓ | ✓ | ✓ | | | | | | |
| `reservation.override_rate` | ✓ | ✓ | ✓ | | | | | | | |
| `reservation.no_show` | ✓ | ✓ | ✓ | | | | | ✓ | | |
| `room.assign` (tape chart moves) | ✓ | ✓ | ✓ | ✓ | | | | | | |
| `frontdesk.checkin` / `.checkout` | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | |
| `hk.read` | ✓ | ✓ | ✓ | ✓ | ✓ | own | | ✓ | | ✓ |
| `hk.update_status` | ✓ | ✓ | ✓ | | ✓ | own | | | | |
| `hk.assign` | ✓ | ✓ | | | ✓ | | | | | |
| `room.block` (out of order/service) | ✓ | ✓ | ✓ | | ✓ | | | | | |
| `maintenance.create` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | | | |
| `maintenance.manage` | ✓ | ✓ | | | ✓ | | | | | |
| `folio.read` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | ✓ |
| `folio.post` / `.transfer` / routing | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | |
| `folio.reverse` | ✓ | ✓ | ✓ | | | | ✓ | | | |
| `folio.settle_with_balance` | ✓ | ✓ | ✓ | | | | | | | |
| `payment.collect` | ✓ | ✓ | ✓ | ✓ | | | | ✓ | | |
| `payment.refund` | ✓ | ✓ | | | | | ✓ | | | |
| `invoice.issue` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | |
| `invoice.credit_note` | ✓ | ✓ | | | | | ✓ | | | |
| `accounting.read` | ✓ | ✓ | | | | | ✓ | ✓ | | ✓ |
| `accounting.manage` (COA, charge codes, taxes) | ✓ | ✓ | | | | | ✓ | | | |
| `payment_provider.manage` | ✓ | ✓ | | | | | ✓ | | | |
| `night_audit.run` | ✓ | ✓ | | | | | ✓ | ✓ | | |
| `reports.read` | ✓ | ✓ | ✓ | | | | ✓ | ✓ | ✓ | ✓ |

**Platform roles** (StayFlo staff, Clerk `publicMetadata.platformRole`):

- `support`: read tenants, view the DLQ, and impersonate with a reason.
- `superadmin`: everything `support` can do, plus change plans, suspend tenants, and retry dead jobs.
- While impersonating, `payment.refund`, `night_audit.run`, `invoice.credit_note` and `staff.manage` are **blocked**.

## 4. MVP functional requirements (Phase 1)

Acceptance criteria (AC) use Given / When / Then.

### M1 — Tenant onboarding & properties
- **FR-1.1** After sign-up, a user creates or selects an organization (the existing Clerk flow), then lands in an onboarding wizard: property basics → room types → rooms → base rate → taxes (Nepal defaults).
- **FR-1.2** Org admins create, edit and deactivate properties: name, slug, timezone, currency, address, VAT PAN, check-in/out times, fiscal calendar (`nepal`/`gregorian`), optional night audit auto-run time.
- **FR-1.3** Property creation seeds a chart of accounts, standard charge codes, Nepal tax defaults (10% service charge, 13% VAT compound), and the first business date = today in the property timezone.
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
- **FR-5.1** Guest profiles are shared across the group's properties: name, contact, nationality, ID document, passport/visa (foreigners), address, company, VIP flag, notes, consent.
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
- **FR-8.2** Check-in: confirm guest details, capture ID (scan upload), record foreign-guest fields (passport, visa, arrived from, next destination), assign or confirm the room (must be clean or inspected unless overridden), collect a deposit (optional), and print the registration card.
- **FR-8.3** Walk-in: quick create plus check-in in one flow.
- **FR-8.4** Check-out: review folios, settle balances, issue invoices, and mark the room dirty, which creates an HK departure task.
- **FR-8.5** Early check-out and late check-out adjust nights and inventory accordingly.
- AC: *Given* a folio with a non-zero balance, *when* a front desk agent checks out, *then* it is blocked unless the user has `folio.settle_with_balance`.

### M9 — Housekeeping & maintenance
- **FR-9.1** Room status board: HK status (clean/dirty/inspected/pickup) × occupancy (vacant/occupied/due out/arrival), with filters by floor and attendant.
- **FR-9.2** Daily tasks are generated at night-audit close: departures, stayovers, inspections. The supervisor assigns attendants (manually or by balanced auto-split).
- **FR-9.3** A mobile attendant view lists the attendant's own tasks with one-tap start, done and needs-maintenance.
- **FR-9.4** Maintenance tickets: room or asset, priority, assignee, status. They can optionally block the room OOO.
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

### M13 — Invoicing (Nepal VAT-ready)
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
- **FR-14.5** Reports (per business date or range, with CSV/XLSX export through a background job): daily revenue, occupancy/ADR/RevPAR, arrivals and departures, in-house list, payments by method, tax summary, trial balance, audit log extract.
- AC:
  - *Given* the worker crashes during step 2, *when* the audit is retried, *then* no night is double-posted.
  - *Given* a closed day, *when* someone tries to post on it, *then* the DB rejects it.

### M15 — Data migration engine
- **FR-15.1** Import rooms (with room types), guests, and future reservations from CSV or XLSX (≤ 50k rows, ≤ 20 MB).
- **FR-15.2** Column mapping UI with auto-suggest, saved templates per org, and transforms (date formats including BS → AD, phone normalization, name splitting).
- **FR-15.3** Staging validation with per-row errors and a downloadable error file. Dry-run shows what will be created, plus conflicts (no availability, duplicate guest).
- **FR-15.4** Commit in background chunks with live progress. Partial failures are listed per row.
- **FR-15.5** Rollback an entire batch while none of its rows have been referenced since. Otherwise rollback is blocked with a report.
- AC: *Given* an imported reservation that has since been checked in, *when* the batch rollback is requested, *then* it is blocked and lists that reservation.

### M16 — SaaS plans & billing
- **FR-16.1** Plans: Starter, Professional, Group, with limits (properties, rooms) and feature flags.
- **FR-16.2** Subscription status (trialing, active, past_due, suspended) is managed by super-admin in MVP. Payment is collected off-platform (bank, Fonepay).
- **FR-16.3** Tenant billing page shows plan, usage against limits, and status. Suspended tenants are read-only.
- AC: *Given* a suspended tenant, *when* any mutation is attempted, *then* it fails with `TENANT_SUSPENDED`. Reads keep working.

### M17 — Super-admin support desk
- **FR-17.1** Tenant list and search, tenant detail (properties, users, plan, usage, recent errors).
- **FR-17.2** Change a plan, extend a trial, suspend or reactivate, all audit-logged.
- **FR-17.3** Job dashboard: dead jobs with payload and error, and a retry button.
- **FR-17.4** Impersonate a tenant user through Clerk, with a required reason. A persistent banner shows during impersonation.

### M18 — Localization & Nepal specifics
- **FR-18.1** UI in English and Nepali (language switcher, persisted per user).
- **FR-18.2** NPR formatting (lakh/crore grouping: `1,00,000`). BS dates shown alongside AD on dashboards, invoices and reports.
- **FR-18.3** Nepal fiscal year (Shrawan–Ashadh) for invoice series and reports.

### M19 — Marketing site
- **FR-19.1** A StayFlo landing page (features, pricing, contact) replaces the boilerplate's demo content, in both locales.

## 5. Non-functional requirements

| Area | Requirement |
|---|---|
| Tenant isolation | Cross-tenant access is impossible through any UI, action or job. It is enforced by app scoping + RLS and covered by automated tests per table. |
| Data integrity | DB-enforced: no overlapping room assignments, no oversell beyond allowance, immutable ledger, balanced journal, gap-free invoices (ARCHITECTURE §6.4). |
| Performance | p95 server time: page RSC < 500 ms, action < 400 ms, tape chart (200 × 31) < 300 ms, availability search < 200 ms. Night audit for 200 in-house rooms < 60 s. |
| Availability | 99.5% monthly for the app during MVP. The worker can be down ≤ 15 min without data loss (the outbox buffers). |
| Backup / DR | Neon point-in-time restore (7-day minimum), RPO ≤ 5 min, RTO ≤ 4 h. Quarterly restore drill. |
| Security | OWASP ASVS L2 targets. Webhook signature and lookup verification. Encrypted provider secrets. PII access gated and logged. Impersonation audited. |
| Accessibility | WCAG 2.1 AA for core flows (booking, check-in/out, folio, HK mobile). Keyboard-operable tape chart, with a list alternative. |
| Devices | Front desk on desktop and tablet (≥ 1024 px). HK attendant on mobile (≥ 360 px). Latest two versions of Chrome, Edge, Safari and Firefox. |
| i18n | Every UI string is in `en.json` and `ne.json`. `check:i18n` passes in CI. |
| Observability | Every request and job has structured logs with tenant context. Errors go to Sentry with org/property tags. Job failures alert. |
| Auditability | Every mutation is in `audit_log`, retained ≥ 7 years for finance entities (IRD), and readable through reports. |
| Data retention | Guest PII deletion on request, anonymizing the guest while keeping financial records (Phase 2 tooling; MVP manual via support). |

## 6. Phase 2 and Phase 3 backlog

### Phase 2 — Distribution, compliance, finance depth
- **Direct booking site (Domain 7):** 3–5 Next.js hotel templates configured through structured JSON (branding, content, gallery, amenities), served at `[slug].stayflo.com` through middleware host rewrite. Live availability and booking with the same quote and reservation services, plus online payment. Hooks for custom domains + auto-SSL (Vercel domains API) and SEO.
- **OTA channel manager:** 2-way ARI push and reservation pull through an aggregator (e.g. SiteMinder or STAAH-type partner, decided in Phase 2). Mapping of room types and plans. Sync queues are built on the outbox.
- **IRD CBMS real-time sync** of invoices and credit notes, plus the certification report pack.
- **City ledger / AR:** company accounts, transfers from folios, statements, aging.
- **Multi-currency group consolidation**, FX revaluation.
- **Corporate & travel agent portal (B2B):** negotiated rates, allotments, commissions.
- **Dynamic pricing rules:** occupancy and lead-time based adjustments, with a forecast-driven version later.
- **Group blocks / allotments**, deposits schedules.
- **Read replica** for reports. Advanced MIS dashboards and forecasting.
- **Stripe Billing adapter** for StayFlo subscriptions (non-Nepal entity), and Stripe guest payments for non-Nepal tenants.

### Phase 3 — Ancillary, workforce, guest experience, platform
- **POS** (restaurant, bar, room service) with KOT, table management and room-charge posting to folios. Minibar.
- **Banquets & events**, spa & wellness bookings, concierge and transport.
- **Inventory & procurement** (stores, purchase orders, recipes/costing).
- **Staff HR:** shifts, attendance, payroll (Nepal SSF/tax).
- **Guest CRM & loyalty**, omnichannel messaging (SMS, WhatsApp, email), pre-arrival upsells, digital check-in.
- **Reputation management** (review aggregation and responses).
- **Open API (`/api/v1`) with API keys, webhooks, and a hardware hub** (key cards, POS printers, fiscal printers).
- **Tenant-defined custom roles**, SSO/SAML for large groups, and a white-label custom domain for the PMS.

## 7. Out of scope (all phases unless revisited)

- A drag-and-drop website builder (templates + JSON configuration only).
- An on-premise deployment option.
- Native mobile apps (responsive web only; PWA possible later).
- Full general-ledger accounting replacement. StayFlo exports journals to external accounting (Tally and similar) in Phase 2.
