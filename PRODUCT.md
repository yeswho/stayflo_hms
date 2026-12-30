# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Front-desk agents and front office managers.** Shift work at a busy lobby desk, on desktop or tablet (≥ 1024 px). They book, move rooms on the tape chart, check guests in and out, and take payments while a guest waits at the counter. A returning guest's check-in should take ≤ 90 seconds.
- **Housekeeping attendants**, on a phone (≥ 360 px) while walking the floors. They need one-tap room status updates. **Housekeeping supervisors** use a desktop status board to assign tasks.
- **Accountants and night auditors**, on the night shift or in the back office. They post charges, reverse mistakes, run night audit, and issue VAT invoices and ledger reports.
- **General managers and revenue managers.** They control rates, restrictions, overbooking allowances, approvals and reports for one property or across the group.
- **Group owners / admins** (1–10 hotels, an occasional laptop user). They set up properties and staff, watch group performance and control billing. **They are the buyer** the public StayFlo site has to convince.
- **StayFlo support agents** (internal). They look up tenants, change plans, recover failed jobs and impersonate users under audit.

## Product Purpose

StayFlo is a cloud hotel management system (PMS) for hotel groups and independent hotels. It launches in Nepal and India and works in any country. It replaces paper, desktop PMSs and spreadsheets at the front desk, in housekeeping and in accounts. That covers reservations, the tape chart, check-in/out, folios, payments, VAT invoices and night audit. It also migrates existing data from spreadsheets.

Success means:
- A new property goes live in a day.
- Zero double-booked rooms, unbalanced journals or invoice-number gaps.
- Night audit finishes in under two minutes for 200 rooms.

## Positioning

StayFlo is a PMS built around how hotels operate where they are. Each property belongs to a country, and its market sets the local rules (Unit 8.1):
- **Nepal:** Bikram Sambat dates beside AD, NPR in lakh and crore, Khalti and Fonepay QR, IRD-ready VAT invoices with the PAN, the Shrawan–Ashadh fiscal year.
- **India:** INR in lakh and crore, GST as CGST and SGST by room-price slab, GST invoices with the GSTIN, the April–March fiscal year.
- **Anywhere else:** the property's own currency and time zone, the calendar fiscal year, a tax ID on invoices, and taxes the accountant adds.
- Gap-free invoices with credit notes instead of voids, everywhere.
- A full Nepali interface beside English.

Data integrity is enforced by the database itself, not just the app: no overbooking past the allowance, no overlapping room assignments, an append-only ledger and balanced double-entry.

## Operating Context

- **Multi-tenant SaaS.** One subscription covers a hotel group with several properties. Staff switch between properties, and each property has its own timezone, currency and **business date** (hotel "today", advanced by night audit, not the wall clock).
- **Two surfaces, different jobs:**
  - **Staff PMS/POS screens** are operational tools used for hours each shift. Front-desk work is often keyboard-driven, under time pressure, with a guest present.
  - **Public pages** are the StayFlo marketing site, and in Phase 2 the hotels' own booking websites.
- **Bilingual**: English and Nepali (Devanagari), switchable per user.
- **Rituals**: the shift handover, the nightly audit and day close, the morning housekeeping board and the guest at the counter.
- **Money and dates in documents**: invoices and registration cards print both AD and BS dates and NPR amounts.

## Capabilities and Constraints

- MVP (Phase 1) modules:
  - Tenancy and properties; staff and roles.
  - Rooms, rates and restrictions; guests; reservations.
  - Tape chart; front desk; housekeeping and maintenance.
  - Folios; payments; taxes and accounting; invoicing; night audit and reports.
  - CSV migration; SaaS plans; super-admin; a localisation layer.
- Phase 2: the direct booking site, an OTA channel manager and CBMS sync.
- Phase 3: POS/F&B and beyond.
- Ten per-property roles with a fixed permission matrix (PRD §3). The UI hides actions a role can't take, but the server enforces permissions.
- Stack: Next.js App Router, React 19, Tailwind 4 with shadcn/ui primitives, Clerk, and next-intl (`en`, `ne`).
- Devices:
  - Front desk on desktop and tablet (≥ 1024 px).
  - Housekeeping attendants on mobile (≥ 360 px).
  - The latest two versions of Chrome, Edge, Safari and Firefox.
- Performance targets:
  - Page < 500 ms.
  - Tape chart for 200 rooms × 31 days < 300 ms.
  - Availability search < 200 ms.
- Terminology: tape chart, folio, posting, reversal, business date, night audit, rate plan, room type, out of order / out of service, BS / AD.
- Open decisions: logo and wordmark, voice and tone of copy, and pricing.

## Brand Commitments

- **Name:** StayFlo. There is no logo, wordmark or defined voice yet. Don't invent them.
- **Binding visual constraints from the founder:**
  - Restrained, about 90% neutral monochrome. Printed documents: `#FAFAFA` background, `#FFFFFF` surfaces, `#18181B` ink. On screen the light theme softens this to warm linen (`#E7E3DC`, `#F2EFE9`, `#1C1A17`), because pure white glared on all-day front-desk monitors (founder's request, Dec 2026).
  - Colour only where it carries meaning.
  - Tabular monospace figures for room numbers, prices, dates and folio and invoice numbers.
  - 1px hairline borders rather than heavy shadows or nested cards.
  - No decorative or generic gradients.
  - Staff screens are dense and keyboard-first; public hotel sites are editorial.

## Evidence on Hand

- No pilot hotels, customers, testimonials, case studies, press or metrics exist yet. Never fabricate them.
- The real product UI exists in the codebase (`src/app/[locale]/(auth)/dashboard/**`) and can be shown as-is.

## Product Principles

1. **Speed at the counter.** Every front-desk flow is judged by how fast it is with a guest waiting: fewest steps, keyboard paths and no surprises.
2. **Trust through correctness.** Money, dates and inventory must always be right and auditable. Corrections are visible reversals, never silent edits.
3. **Local by market.** Each country's currency, taxes, tax ID, fiscal year, dates and payment methods are first-class, not add-ons. Nepal's BS dates and Nepali language stay as first-class as on day one.
4. **One calm system.** Many roles, one consistent interface. Each role sees only what it can act on.

## Accessibility & Inclusion

- WCAG 2.1 AA for the core flows: booking, check-in/out, folio, and the housekeeping mobile view.
- A keyboard-operable tape chart, with a list alternative.
- Devanagari must render properly: a font that covers it, and line heights tall enough for its stacked forms and conjuncts.
