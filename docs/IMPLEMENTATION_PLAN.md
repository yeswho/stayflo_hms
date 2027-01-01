# StayFlo HMS — Implementation Plan

> Companion documents: [ARCHITECTURE.md](./ARCHITECTURE.md) (how) and [PRD.md](./PRD.md) (what; `FR-x.y` IDs).
> The MVP is built as **Phases P0–P7** of small **Vertical Units**. Each unit is roughly one focused session or PR (~300–800 changed lines).

## How to execute a unit

1. Execute **one unit at a time**, in order, and only when instructed ("execute Unit X.Y").
2. Read the unit, its dependencies, and the referenced ARCHITECTURE sections before coding.
3. Build vertically: **schema/migration → service (pure logic first) → repo → actions → UI → tests**.
4. **Mandatory gate.** Every item must pass before the unit is reported done:
   ```shell
   npm run check:types && npm run lint && npm run test
   ```
   Also run `npm run check:deps` (knip; it runs on commit anyway) and, if locale files changed, `npm run check:i18n`. Run `npm run db:generate` whenever a `schema.ts` changes, and commit the generated migration.
5. Stop. Report what was built, the gate output, and any deviations. Wait for review before starting the next unit.

**Unit definition of done (applies to every unit)**

- Every new table has `org_id` (and `property_id` if property-scoped), composite tenant FKs, an RLS policy in the custom migration, and an isolation test (from Unit 0.4 on).
- Every mutation is an `action()` with a permission, a Zod input, and an audit log entry.
- Every user-visible string is in `en.json` **and** `ne.json`. The `ne` text may be marked `TODO-ne` until translated, but the key must exist.
- No unused exports or files (knip). No `any`. No `parseFloat` on money.
- Tests cover the happy path, the authorization denial, and the unit's key invariant.
- A public (non-Clerk) mutation goes through `guestAction()` with a rate limit and a `guest` audit entry (ADR-026), never a hand-rolled route.

Test file conventions (set up in Unit 0.2):
- `*.test.ts`: pure unit tests (node).
- `*.test.tsx`: UI tests (browser).
- `*.int.test.ts`: service integration tests on in-process PGlite.
- `*.pg.test.ts`: concurrency tests on real Postgres. These run only when `TEST_PG_URL` is set, which it is in CI.
- `tests/e2e/*.e2e.ts`: Playwright.

---

## Phase P0 — Foundation

### Unit 0.1 — Boilerplate cleanup, StayFlo identity, en + ne locales
- **Depends on:** none · **Covers:** FR-18.1 (partial), ADR-023/024
- **Build:**
  - Remove `todoSchema` (new migration dropping `todo`), `DemoBadge` and its usage, `DemoBanner`, `Sponsors`/`SponsorLogos`, and the boilerplate `PricingPlans` placeholders that become unused. Delete or adjust their tests and stories.
  - `AppConfig`: name `StayFlo`. Locales are `en` and `ne` (`नेपाली`). Remove `fr.json`. Add `ne.json` mirroring `en.json`. `ClerkLocalizations` maps `ne → enUS`.
  - Keep a minimal neutral marketing page (rebuilt properly in 7.5).
- **Tests:** existing tests updated. `I18n.e2e.ts` switches to `ne`.
- **Done when:** the gate passes, `npm run check:i18n` passes, `npm run build-local` succeeds, and there are no references to `fr`, `todo` or `DemoBadge`.

### Unit 0.2 — Database tooling: btree_gist, integration test harness, docker-compose
- **Depends on:** 0.1 · **Covers:** ADR-005 (spike), test strategy
- **Build:**
  - Add `-e btree_gist` to `db-server:file`, `db-server:memory` and the Playwright `webServer` command.
  - Custom migration `CREATE EXTENSION IF NOT EXISTS btree_gist`.
  - **Spike:** a throwaway table with `EXCLUDE USING gist` in a test proves overlap rejection on PGlite. If it fails, switch local dev to docker-compose Postgres and record the change in ARCHITECTURE ADR-005.
  - `tests/support/db.ts`: creates an in-process PGlite with btree_gist (`drizzle-orm/pglite`), runs migrations once per file, and provides a `resetDb()` helper.
  - Vitest projects: add `integration` (`src/**/*.int.test.ts`, node) and `pg` (`src/**/*.pg.test.ts`, skipped without `TEST_PG_URL`). Exclude both from `unit`.
  - `docker-compose.yml`: `postgres:16` + `redis:7`.
  - CI: add a Postgres service container and `TEST_PG_URL`.
- **Tests:** the exclusion-constraint spike test (integration), plus the same spike as a `pg` test.
- **Done when:** the gate passes, and `npm run dev` starts with the extension loaded.

### Unit 0.3 — Tenancy schema & Clerk webhook mirror
- **Depends on:** 0.2 · **Covers:** FR-1.2 (schema), FR-2.1 (mirror), ADR-002
- **Build:**
  - `features/tenancy/schema.ts`: `organization`, `org_member`, `property` (all columns from ARCHITECTURE §6.3).
  - `src/models/Schema.ts` re-exports feature schemas.
  - `/api/webhooks/clerk` route verifies svix (`CLERK_WEBHOOK_SIGNING_SECRET` in `Env`, Clerk's own variable name), then upserts on `organization.*` and `organizationMembership.*`, and handles deletions.
  - `server/db.ts` adds `withSystem()` (used only here).
- **Tests:** integration tests for webhook handler idempotency (replayed event leads to the same state) and signature rejection.
- **Done when:** the gate passes, and a local org created through Clerk appears in `organization` (manual check documented in the PR).

### Unit 0.4 — Tenant context, RLS, `action()` factory, audit log, idempotency
- **Depends on:** 0.3 · **Covers:** ADR-004, ADR-021, FR-2.4
- **Build:**
  - Migration: role `stayflo_app` (NOLOGIN), grants, and `ENABLE`/`FORCE` RLS + policy on the tenancy tables.
  - New tables: `audit_log` (append-only trigger) and `idempotency_key`.
  - `server/tenant.ts`: `requireTenant(propertySlug)` and `requireOrgContext()` build the context from `auth()`, wrapped in React `cache()` (ARCHITECTURE §3.1). `action()` checks the `propertyId` assertion and returns `TENANT_CHANGED` on a mismatch.
  - `proxy.ts`: keep the locale prefix on the organization-selection and sign-in redirects.
  - `server/db.ts`: `withTenant(ctx, fn)`.
  - `server/errors.ts`: `DomainError`, PG error translation, retry policy.
  - `server/action.ts`: `action()` with scope, permission (stub `can` that allows only OA until 0.5), Zod, idempotency, audit.
  - `server/audit.ts`: `recordAudit(tx, ctx, …)`.
  - ESLint: restrict `@/libs/DB` imports to `src/server/db.ts`. Add the `@/features/*/*` boundary rule.
- **Tests:** RLS isolation (org A can't see org B even with the WHERE filter omitted), action pipeline unit tests (validation error, forbidden, idempotent replay, `TENANT_CHANGED` when the asserted propertyId differs), audit trigger rejects UPDATE.
- **Done when:** the gate passes.

### Unit 0.5 — RBAC matrix, property grants, staff management UI
- **Depends on:** 0.4 · **Covers:** FR-2.1–2.3, PRD §3, ADR-003
- **Build:**
  - Schema: `property_member`.
  - `server/rbac.ts`: `PROPERTY_ROLES`, `PERMISSIONS`, `ROLE_PERMISSIONS` (exactly the PRD §3 matrix), `can()`, `assertCan()`. Replace `src/types/Auth.ts` stubs.
  - Service: grant, change and revoke a role. GM can't grant GM. A user can't change their own grants.
  - UI: `/dashboard/staff` lists org members (from the mirror) and their per-property roles, with an inline role picker per editable cell (built instead of dialogs, to avoid a Radix dialog dependency). A `<Can>` component hides controls.
- **Tests:** a matrix snapshot test (role → permissions equals PRD table), grant rules, UI test for hidden controls.
- **Done when:** the gate passes.

### Unit 0.6 — Properties: create/settings, switcher, property-scoped routing
- **Depends on:** 0.5 · **Covers:** FR-1.2, FR-1.4, ADR-022
- **Build:**
  - Property service: create, update, deactivate. Plan limit check stubbed as unlimited until 7.1. Create opens the first `business_day` (new table) at the property-local today.
  - Routes: `/dashboard/properties` (list and create), `/dashboard/[propertySlug]` layout that resolves the property through `requireTenant('property')` and returns 404 on miss, plus a settings page.
  - Property switcher in the dashboard header. A last-used cookie drives the redirect from `/dashboard`.
  - Update `proxy.ts` matcher comments if needed.
  - *As built:* the cookie is set in `proxy.ts` (`<orgId>:<slug>`). An org admin creates and deactivates; a GM edits settings. Slug and currency are fixed after creation. Reserved slugs are in `src/libs/PropertyRouting.ts`. A missing property and a property without a grant both return the same 404. Creating a property inserts the organization row if the Clerk webhook hasn't arrived yet.
- **Tests:** cross-org slug returns 404 (integration), a non-granted member is denied, timezone business-date seeding for Asia/Kathmandu.
- **Done when:** the gate passes.

### Unit 0.7 — Outbox, relay, worker entrypoint, BullMQ, job_run
- **Depends on:** 0.4 · **Covers:** ADR-017
- **Build:**
  - Schema: `outbox` and `job_run`.
  - `server/outbox.ts`: `emit(tx, topic, payload, { dedupeKey? })`.
  - `src/workers/index.ts`: relay loop (`FOR UPDATE SKIP LOCKED`), queue registry, a `runJob()` wrapper with idempotency, graceful shutdown, and `/healthz`.
  - `Env`: `REDIS_URL`, `DATABASE_URL_DIRECT` (optional, falls back to `DATABASE_URL`).
  - Scripts: `worker:dev` (tsx watch), `worker:build`. Add the worker entry to `knip.config.ts`.
  - Topic `system.ping` with a handler for an end-to-end check. Add a Dockerfile for the worker.
- **Tests:** integration tests for relay dispatch and marking (mock queue), `runJob` idempotency (second run skipped), failure marks the job `dead` after max attempts.
- **Done when:** the gate passes, and with `docker compose up redis` running, `worker:dev` processes a ping (documented manual check).
- *As built:* worker env in `src/libs/WorkerEnv.ts` (not `Env.ts`, which needs Clerk keys); the outbox has an INSERT-only RLS policy and per-org dedupe; a `relay.pg.test.ts` covers parallel relays on real Postgres; Sentry for dead jobs is deferred to Unit 6.3. See ARCHITECTURE §8 "As built".

### Unit 0.8 — Money, Bikram Sambat and fiscal-year utilities
- **Depends on:** 0.1 · **Covers:** FR-18.2, FR-18.3, ADR-009/015
- **Build:**
  - `src/utils/money.ts`: bigint minor-unit arithmetic, bps percentages with half-up rounding, `allocate()`, `formatMoney()` with lakh grouping for `ne-NP`/`en-IN` styles.
  - `src/utils/nepali-date.ts`: AD↔BS conversion from a lookup table (BS 2000–2100), format helpers.
  - `src/utils/fiscal-year.ts`: `fiscalYearOf()` for Nepal and Gregorian calendars.
  - `<DualDate>` UI component.
  - ESLint `no-restricted-syntax` against `parseFloat` and `Number(` on money in finance features (scaffolded for later folders).
- **Tests:** exhaustive unit tests: rounding edge cases, allocation sums, ≥ 30 known AD/BS pairs including month and year boundaries, fiscal-year boundary dates.
- *As built:* the BS table covers 2000–2090, not 2100. No source has published data past the mid-2080s, and 2084–2090 are marked provisional (ARCHITECTURE §9). Nepali formatting of money and dates is done in code, not Intl (Intl falls back to English without locale data). `tsconfig` target raised to ES2020 for bigint literals (type-checking only).
- **Done when:** the gate passes.

---

## Phase P1 — Inventory & Rates

> **UI units (from P1 on):** follow CLAUDE.md's "Frontend & UI design workflow" (ADR-025). A unit with UI is done only after `/impeccable audit` and `/impeccable polish` have run on its screens and their findings are fixed, in addition to the gate.

### Unit 1.1 — Room types & rooms
- **Depends on:** 0.6 · **Covers:** FR-3.1
- **Build:** Schema `room_type` and `room` (RLS, composite FKs, `import_batch_id`). Services and actions for CRUD with validation (unique codes and numbers, occupancy limits). Pages: `/[propertySlug]/settings/rooms` with type and room lists, dialogs, bulk add of rooms (number range).
- **Tests:** integration tests for CRUD, uniqueness and isolation; permission denial for FD.
- **Done when:** the gate passes.
- *As built:* create and edit happen in a right-hand side sheet, not modal dialogs (ADR-025, Operate mode); types table on top, rooms grouped by type below. Nothing is deleted, only deactivated (no DELETE grant). `room` → `room_type` FK includes `property_id`. Bulk add takes a prefix and a range of at most 200 rooms, with a live preview. Everyone with property access can read the page; `inventory.manage` (GM, org admin) edits. This unit also applied the monochrome palette app-wide (`global.css`, hairline borders instead of shadows) and the `num` utility for tabular figures.

### Unit 1.2 — Inventory materialization & overbooking allowance
- **Depends on:** 1.1, 0.7 · **Covers:** FR-3.2, FR-4.4, ADR-005/006
- **Build:**
  - Schema `room_type_inventory` with the CHECK constraint.
  - Service: `materialize(property, from, to)` (idempotent upsert), plus recompute of `physical` on room add or remove for future dates.
  - Room create and deactivate emit outbox `inventory.recompute`. A daily scheduler extends the horizon to 730 days.
  - UI: overbooking allowance editing (per type, date range).
- **Tests:** integration: materialization is idempotent, a CHECK violation when `sold > capacity`, adding a room increments future `physical` only.
- **Done when:** the gate passes.
- *As built:* `physical` is recomputed in the room change's own transaction instead of through an outbox `inventory.recompute` job, so an oversell is refused at the action (ARCHITECTURE §6.3 "As built (Unit 1.2)"). The daily scheduler fans out per property through the outbox. The inventory page `/dashboard/[propertySlug]/inventory` shows rooms left per type and night (14 per page) and sets overbooking in a side sheet; readable with `rates.read`, editable with `rates.manage` (GM, revenue manager, org admin).

### Unit 1.3 — Rate plans & derivation
- **Depends on:** 1.1 · **Covers:** FR-4.1
- **Build:** Schema `rate_plan`. Service: CRUD, derivation validation (parent must be a base plan, depth ≤ 2, no cycles), cancellation policy schema (Zod: free until N days or hours, then a fee type). Pages: rate plan list and editor.
- **Tests:** derivation rule unit tests, integration CRUD.
- **Done when:** the gate passes.
- *As built:* derivation is one level (base → derived), checked in the service under row locks and backed by a trigger. Derived plans follow by ± % (basis points) or ± amount (minor units). The page is `/dashboard/[propertySlug]/rates/plans`: a list with derived plans under their base, and a side-sheet editor (ARCHITECTURE §6.3 "As built (Unit 1.3)").

### Unit 1.4 — Rate grid & restrictions
- **Depends on:** 1.3, 1.2 · **Covers:** FR-4.2, FR-4.3
- **Build:**
  - Schema `rate_price` and `rate_restriction`.
  - Service: bulk set or adjust by date range and weekday mask (one batched upsert), restriction set and clear.
  - UI: grid (room types × dates, 14/30-day window, virtualized) with inline edit and a bulk-edit dialog. Derived plans are shown read-only and computed.
- **Tests:** bulk edit with a weekday mask (integration), UI test of the grid's inline edit.
- **Done when:** the gate passes.
- *As built:* `/dashboard/[propertySlug]/rates` with a 14- or 30-night window. Bulk editing is in a side sheet rather than a dialog, and the grid isn't virtualized (it shows a few hundred cells at most). Restrictions use `UNIQUE NULLS NOT DISTINCT` and are deleted when cleared. A trigger keeps prices on base plans only (ARCHITECTURE §6.3 "As built (Unit 1.4)").

### Unit 1.5 — Availability & quote service
- **Depends on:** 1.4 · **Covers:** FR-4.5, ADR-007
- **Build:**
  - Pure `quote()` (nightly prices with derivation and occupancy extras, restrictions evaluation with reasons).
  - Pure `computeTaxes()` **interface stub**. Unit 4.1 fills in real rules; until then it returns no tax lines.
  - `searchAvailability(property, arrival, departure, occupancy)` → types × plans with remaining inventory.
  - UI: availability search panel (reused by the booking form).
- **Tests:** unit tests for derivation and restriction matrix (min LOS, CTA, CTD, stop-sell); integration test for remaining counts.
- **Done when:** the gate passes.
- *As built:* `computeTaxes()` lives in a new `features/accounting` (stub; Unit 4.1 fills it). The search page is `/dashboard/[propertySlug]/availability` (`rates.read`); stays are limited to 30 nights. `quote()` reports every reason a plan can't be sold, not just the first (ARCHITECTURE §6.3 "As built (Unit 1.5)").

---

## Phase P2 — Reservations & Front Desk

### Unit 2.1 — Guests
- **Depends on:** 0.6 · **Covers:** FR-5.1–5.3
- **Build:** Schema `guest` (org-scoped). Service: create, update, search (prefix ILIKE on indexed lowercase columns), duplicate detection, PII masking by permission. Pages: `/dashboard/guests` list, search, detail with stay history placeholder. A `GuestPicker` component.
- **Tests:** PII masking, duplicate warning, isolation across orgs.
- **Done when:** the gate passes.
- *As built:* PII is masked for everyone by default and shown only through an audited reveal action (`guest.pii.read`). Duplicates are warned about on create, with a "create anyway". Search by confirmation number moves to Unit 2.2. The `GuestPicker` is the guests list's search box (ARCHITECTURE §6.3 "As built (Unit 2.1)").

### Unit 2.2 — Create reservation (inventory-safe)
- **Depends on:** 1.5, 2.1 · **Covers:** FR-6.1, FR-6.2, FR-6.6, ADR-005
- **Build:**
  - Schema `reservation` and `reservation_night`. The `folio` shell (window 1) is minimal here and fleshed out in 4.2.
  - Service `createReservation`: quote → conditional inventory update → insert reservation and nights → outbox `reservation.created` → audit.
  - Confirmation number generator (per-property sequence).
  - Rate override with permission and reason.
  - UI: booking form (dates, occupancy, availability panel, guest picker, plan, special requests) and a reservation detail page.
- **Tests:**
  - Integration: happy path and `NO_AVAILABILITY`.
  - **`pg` concurrency test:** 20 parallel bookings for 5 rooms produce exactly 5 successes.
- *As built:* The quote is the availability search's code, run in the booking transaction. Confirmation numbers are `POK-100001`: per property and gap-free. A rate override needs `reservation.override_rate` and a reason, and may price nights with no price. `NO_AVAILABILITY` comes from the snapshot, the row count, or the CHECK violation. Booking is unassigned (rooms come in 2.4). The booking page is composed at route level from three features. The guest profile shows the stay history, and guest search takes confirmation numbers (ARCHITECTURE §6.3 and §7.1 "As built (Unit 2.2)").
- **Done when:** the gate passes, including the concurrency test in CI.

### Unit 2.3 — Modify, cancel, no-show
- **Depends on:** 2.2 · **Covers:** FR-6.3–6.5
- **Build:**
  - Service: modify (date, type, plan or occupancy diff, ordered inventory adjustments, re-snapshot, `version` check), cancel (release remaining nights, fee calculation from policy, posting deferred to 4.2 through an outbox event `reservation.cancelled`), manual no-show.
  - UI: edit dialog with re-quote diff, cancel dialog with reason.
- **Tests:** inventory invariants after each operation, `VERSION_CONFLICT` on a stale edit.
- *As built:* The service locks the reservation row and checks its version. Inventory changes run one UPDATE per room type, in type order. Prices of kept nights are kept unless the type, plan or occupancy changes. Fees come from a pure `cancellationFee()` at the hotel's clock (check-in time fixed at 14:00 for now), and waiving one needs `reservation.override_rate`. `reservation.cancelled` covers both cancel and no-show. Unposted nights can be deleted; posted ones are guarded by a trigger. The edit sheet has a review step. There are `pg` tests for simultaneous edits and extensions (ARCHITECTURE §6.3 and §7.1 "As built (Unit 2.3)").
- **Done when:** the gate passes.

### Unit 2.4 — Room assignment & exclusion constraint
- **Depends on:** 2.2 · **Covers:** FR-7.2 (service), FR-3.3, ADR-005
- **Build:**
  - Schema `room_assignment` with a custom migration for the gist `EXCLUDE … WHERE released_at IS NULL`.
  - Service: assign, unassign, move (including mid-stay split), extend and shorten (with inventory diffs through 2.3 logic), OOO/OOS block create and remove (adjusts `out_of_order`).
  - `ROOM_CONFLICT` mapping.
  - Auto-assign for a date (prefers clean or inspected rooms, then features).
- **Tests:** integration: overlap rejection, adjacent stays allowed (`[)` bounds), OOO block conflicts, sold-out OOO rejection. `pg` test: concurrent assigns to the same room let exactly one succeed.
- *As built:* Out-of-service blocks stay outside the exclusion; they flag a room without taking it. Assignment rows are release-only (enforced by a trigger). Extending and shortening go through Unit 2.3's modify, which moves the room holds along (`followStay`). Auto-assign doesn't match room features yet. Minimal UI: a room sheet on the reservation page and a Room blocks page; the tape chart in 2.5 and 2.6 takes over (ARCHITECTURE §6.3 and §7.1 "As built (Unit 2.4)").
- **Done when:** the gate passes.

### Unit 2.5 — Tape chart (read)
- **Depends on:** 2.4 · **Covers:** FR-7.1
- **Build:** Query returning rooms × window with assignments, blocks, unassigned-per-type lanes and HK status in ≤ 3 queries (range-overlap via gist). UI: virtualized grid (7/14/31 days), legend, keyboard navigation, a list-view alternative (a11y). Reservation popover.
- **Tests:** query integration test with fixture data, UI rendering test. A perf check script for 200 × 31 is documented.
- *As built:* "Virtualized" means rows use `content-visibility: auto` (they stay in the DOM, so focus and the a11y tree are intact), not JS windowing. The perf check is the `pg` test `tape.pg.test.ts` (200 × 31, median under 300 ms; 14 ms measured locally). It is read-only: bars open a popover; dragging is 2.6. ARCHITECTURE §7.1 "As built (Unit 2.5)".
- **Done when:** the gate passes.

### Unit 2.6 — Tape chart interactions
- **Depends on:** 2.5 · **Covers:** FR-7.2, FR-7.3
- **Build:** Drag-to-assign, move and resize using the 2.4 actions, with optimistic UI and rollback on error. Re-quote confirmation on length change. An auto-assign button for arrivals.
- **Tests:** UI tests for drop rejection reverting the chart. E2E: assign by drag.
- *As built:* Moves are axis-locked (room only). Date changes come from the bar's end handles or Alt+arrows, through the re-quote sheet. There's a keyboard equivalent for every drag. Auto-assign runs for the window's first day, or the business date if later. The E2E needs a Clerk test user and organization (env vars in the file) and skips without them; it is the first signed-in E2E, using `@clerk/testing`. ARCHITECTURE §7.1 "As built (Unit 2.6)".
- **Done when:** the gate passes.

### Unit 2.7 — Check-in, walk-in, check-out (front desk core)
- **Depends on:** 2.4, 0.8 · **Covers:** FR-8.2–8.5
- **Build:**
  - Schema `registration`.
  - S3 storage helper (`server/storage.ts`: presigned PUT/GET, `org/{orgId}/…` keys, `S3_*` env) for ID scans.
  - Service: check-in (room clean or inspected unless overridden, assignment required, status → `checked_in`), walk-in (create + check-in), check-out (folio balance guard placeholder until 4.2: allows when no folio postings exist), early and late departure adjustments. A registration card print view (dual date).
- **Tests:** state machine transitions, room-not-ready override permission.
- *As built:* `checkInStay`, `checkOutStay` and `changeDeparture` live in the reservations feature; `features/frontdesk` adds the registration, the folio guard and housekeeping. The room-not-ready override uses `hk.update_status` (no dedicated permission in the PRD). Walk-in is the booking page at `/walk-in`, with the plan's price and guarantee `none`. The balance guard is a stub returning 0 until Unit 4.2. Deposits wait for P4. The card prints blanks for PII. ARCHITECTURE §7.1 "As built (Unit 2.7)".
- **Done when:** the gate passes.

### Unit 2.8 — Front-desk dashboard
- **Depends on:** 2.7 · **Covers:** FR-8.1
- **Build:** `/[propertySlug]` home: arrivals, departures and in-house lists for the business date with quick actions (check-in/out, assign), and room status counts.
- **Tests:** query integration, UI test.
- *As built:* `getFrontDeskBoard` plus the `FrontDeskBoard` component on the property home. It reuses the Unit 2.7 check-in and check-out sheets; "assign" is auto-assign of the day's arrivals (per-room choice happens in the check-in sheet). Room counts leave out out-of-order rooms. The E2E is Clerk-gated, like Unit 2.6's. ARCHITECTURE §7.1 "As built (Unit 2.8)".
- **Done when:** the gate passes. **E2E:** book → assign → check-in → check-out.

---

## Phase P3 — Housekeeping & Maintenance

### Unit 3.1 — Room status machine & board
- **Depends on:** 2.7 · **Covers:** FR-9.1, FR-3.3 (UI)
- **Build:** Room HK status transitions with `room_status_log`. Check-out sets `dirty`. Status board UI (filters by floor, status, occupancy). OOO/OOS block UI using the 2.4 services.
- **Tests:** transition rules, log written, board query.
- *As built:* The status machine lives in the inventory feature. `room_status_log` is append-only, records hk_status only, and check-out logs its dirty room with a source. The board is `/housekeeping` (`features/housekeeping`) with floor, status and occupancy filters; filtering by attendant waits for Unit 3.2's tasks. Attendants can't inspect, and can't change any room until tasks give them their own. Blocks reuse Unit 2.4's page, opened on a room with `?room=`. ARCHITECTURE §7.1 "As built (Unit 3.1)".
- **Done when:** the gate passes.

### Unit 3.2 — HK tasks & attendant mobile view
- **Depends on:** 3.1 · **Covers:** FR-9.2, FR-9.3
- **Build:** Schema `hk_task`. Service: generate tasks for a business date (departures, stayovers, inspections; idempotent through the unique key), assign (manual and balanced auto-split), and attendant start, done and issue. Mobile-first `/[propertySlug]/hk/my-tasks` showing only the attendant's own tasks.
- **Tests:** generation idempotency, attendant sees only their own tasks (permission `own` filter), UI test at a mobile viewport.
- *As built:* `hk_task` adds `issue` and `issue_at`. Tasks are generated from room holds (a supervisor's button until night audit calls it), and check-out adds the departure task. Auto-split gives runs of neighbouring rooms by weight (departure 2, stayover 1). Done is one tap and moves the room through the status machine; a departure waits for the guest to check out, and only supervisors finish inspections. Pages: `/housekeeping/my-tasks` (not `/hk/my-tasks`) and `/housekeeping/tasks`, plus the board's attendant filter. ARCHITECTURE §7.1 "As built (Unit 3.2)".
- **Done when:** the gate passes.

### Unit 3.3 — Maintenance tickets
- **Depends on:** 3.1 · **Covers:** FR-9.4
- **Build:** Schema `maintenance_ticket`. CRUD and status flow. Optional OOO block creation and release linked to the ticket. List and kanban-lite UI.
- **Tests:** ticket with OOO block, resolving it releases the block.
- *As built:* `maintenance_ticket` adds `hk_task_id`, `created_by` and the resolved/closed times. The flow is open → in progress → resolved → closed, with reopening, and closed is final. Out of order uses the Unit 2.4 room-block service and needs `maintenance.manage` + `room.block`; resolving or closing ends the block from the business date. An attendant's first reported issue on a task opens a ticket. The page is `/maintenance`, a board plus a list. ARCHITECTURE §7.1 "As built (Unit 3.3)".
- **Done when:** the gate passes.

---

## Phase P4 — Finance

### Unit 4.1 — Charge codes, tax engine, chart of accounts
- **Depends on:** 0.8, 0.6 · **Covers:** FR-12.1, FR-12.2, FR-1.3 (seed), ADR-010
- **Build:**
  - Schema `account`, `charge_code`, `tax_code` (validity exclusion), `tax_rule`.
  - Pure `computeTaxes()`, the real implementation replacing the 1.5 stub: percent, fixed per night or person, inclusive back-calculation, compound order, slabs.
  - Property-creation seeding of COA, charge codes and Nepal taxes (hooked into the 0.6 create service).
  - Accounting settings UI.
- **Tests:** exhaustive tax unit tests (Nepal 10% + 13% compound, inclusive equals exact sum, slabs, fixed per person), seeding integration.
- *As built:*
  - Tax codes are versions by date. A rate change ends the version in force and starts a new one, and the database refuses overlapping versions and slabs.
  - Accounts and the room charge code gain a `system_key` role.
  - `computeTaxes(charge, chargeTaxes)` takes the charge code's taxes as data. It covers percent and fixed per night or per guest per night, compound orders, slabs on the price per night, exact negation for reversals, and inclusive back-calculation where net + lines = amount exactly. When no net rounds consistently, the net absorbs at most 2 paisa.
  - Seeding runs in `createProperty`; properties created earlier get an "Add the standard setup" button.
  - Quotes carry the room charge code's taxes.
  - Settings page: `/settings/accounting`.

  See ARCHITECTURE §7.1 "As built (Unit 4.1)".
- **Done when:** the gate passes. Quotes in 1.5 now show taxes.

### Unit 4.2 — Folios & append-only postings
- **Depends on:** 4.1, 2.2 · **Covers:** FR-10.1, FR-10.2, FR-10.5, FR-10.6, ADR-008
- **Build:**
  - Schema `folio` (full) and `folio_posting`.
  - Custom migration: append-only trigger, business-date trigger, grants (no UPDATE/DELETE for `stayflo_app`).
  - Service: post a charge (with tax lines through `computeTaxes`), reverse with a reason, house accounts, computed balance.
  - Consumer of `reservation.cancelled` → cancellation fee posting.
  - Folio UI on the reservation page: windows, lines, post-charge dialog, reverse dialog.
  - The check-out guard from 2.7 now requires a zero balance.
- **Tests:** trigger tests (UPDATE/DELETE fail, wrong business date fails), reverse once only, balance math, check-out blocked with a balance.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.2)". Postings store a charge's net with one tax row per tax under it; the trigger allows only a one-time `journal_entry_id` set. Added: `cancellation` posting source and a `CXL` charge code with the `cancellation_fee` role (`charge_code.system_key` became text + CHECK); windows 2–9 can be added now (routing stays in 4.3); house accounts get `/house-accounts`; managers can check out with a balance from the sheet.
- **Done when:** the gate passes.

### Unit 4.3 — Split folios, routing, transfers
- **Depends on:** 4.2 · **Covers:** FR-10.1, FR-10.3, FR-10.4, ADR-011
- **Build:** Schema `routing_rule`. Additional windows with payee and PAN. A routing evaluation at posting time. Transfers as paired postings (`kind transfer`) between windows or reservations. UI for windows, routing rules and the transfer dialog.
- **Tests:** routing precedence, transfer zero-sum, cross-property transfer rejected.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.3)". Windows with payee and PAN already shipped in 4.2. Routing applies to charges aimed at window 1, most specific rule first; rules can't overlap (EXCLUDE). Transfers move a charge with its taxes as a negated copy plus a copy that keep the kind (charge/tax), `source = transfer`, instead of `kind transfer`, so revenue and per-window VAT invoices need no special case.
- **Done when:** the gate passes.

### Unit 4.4 — Manual payments, refunds
- **Depends on:** 4.2 · **Covers:** FR-11.1, FR-11.4 (manual)
- **Build:** Schema `payment` (append-only). Service: record a payment (cash, card terminal, bank or other, with FX original amount and rate) → payment posting. Manual refund → refund posting. UI: payment and refund dialogs, plus a payments list per folio.
- **Tests:** posting pairs, FX fields required when the currency differs, refund permission.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.4)". `payment` gained `kind payment/refund`, `refunds_payment_id`, `reason` and `card_last4`; amounts are positive with the sign on the posting. Foreign currency is cash-only and converted exactly (`convertAt`). A refund is capped by what is left of its payment, or by the folio's credit. Payments show as folio lines (method, card, reference, FX, refunded so far) rather than a separate list.
- **Done when:** the gate passes.

### Unit 4.5 — PaymentProvider abstraction & Khalti
- **Depends on:** 4.4, 0.7 · **Covers:** FR-11.2, FR-11.5, ADR-012
- **Build:**
  - Schema `payment_intent` and `property_secret` (AES-256-GCM via `ENCRYPTION_KEY`).
  - `PaymentProvider` interface and registry. Khalti adapter: initiate, lookup verify, refund where supported.
  - `/api/webhooks/khalti` return URL and callback: verify through lookup, then an idempotent payment posting.
  - `payments` queue: poll pending intents, expire stale ones.
  - UI: "Collect via Khalti" (link and QR), and gateway settings (test mode).
- **Tests:** adapter tests with a mocked HTTP layer, duplicate callback creates one posting, tampered amount is rejected.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.5)". New `features/payments`; `payment_gateway` holds the switch and test mode, `property_secret` the key (AES-256-GCM, bound to property and name). Khalti ePayment's "webhook" is the browser return URL, so the poll job is what guarantees settlement; both verify through lookup and post only the exact requested amount. The QR code came in 4.6.
- **Done when:** the gate passes.

### Unit 4.6 — Fonepay dynamic QR
- **Depends on:** 4.5 · **Covers:** FR-11.3
- **Build:** Fonepay adapter (QR generation, HMAC-SHA512 `DV` verification, status check). On-screen QR modal with live status (polling an action). Webhook route.
- **Tests:** signature verification vectors, status mapping, idempotent posting.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.6)". QR drawn with the new `uqr` dependency; the notification URL is per property (`?o=&p=`) and only triggers the status check; gateway credentials became one encrypted set per provider (a Khalti key saved during 4.5 must be re-entered). Fonepay has no refund API.
- **Done when:** the gate passes.

### Unit 4.7 — Double-entry journal
- **Depends on:** 4.2 · **Covers:** FR-12.3 (journal), ADR-008
- **Build:**
  - Schema `journal_entry` and `journal_line`, with the append-only and **deferred balance** constraint trigger.
  - Pure `buildJournal(postings, accountMap)` → balanced entries.
  - Service `journalizeBusinessDate(property, date)`: idempotent, sets `folio_posting.journal_entry_id`. It is invoked by night audit in 4.10.
  - Trial balance query and page.
- **Tests:** an unbalanced entry fails at commit, mapping unit tests (charges, taxes, payments, reversals, transfers), trial balance sums to zero.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.7)". One entry per run and business date, summed by account and side; the postings point at it (no `source_id`). Payment method "other" journals to bank. Until night audit (4.10), accountants post with "Post to journal" on the trial balance page. A real-Postgres test covers concurrent runs.
- **Done when:** the gate passes.

### Unit 4.8 — Invoices, credit notes, PDF
- **Depends on:** 4.3, 0.8 · **Covers:** FR-13.1–13.4, ADR-013/014
- **Build:**
  - Schema `invoice_sequence` and `invoice` (immutability trigger allowing only print fields).
  - Service: issue (gap-free number under a row lock, totals snapshot, buyer PAN), credit note (reverses postings, references the original), reprint counter.
  - PDF via a worker job (`exports` queue) stored in S3. HTML print view with dual dates and the amount in words in English and Nepali.
  - Check-out (2.7) issues invoices per window.
- **Tests:** `pg` concurrent issuance is gap-free, a rolled-back tx consumes no number, the immutability trigger works, fiscal-year rollover starts a new series.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.8)". An `invoice_posting` table records what each invoice covers; invoiced charges can't be reversed or moved until a credit note (whole invoice only) reverses them. PDFs come from headless Chromium (`playwright-core`) in the worker, which now needs storage env, Chromium and a Devanagari font. Archived PDFs are the original in English; copies come from the print view. Email delivery is not built.
- **Done when:** the gate passes.

### Unit 4.9 — Night audit pre-checks
- **Depends on:** 4.2, 2.7 · **Covers:** FR-14.1
- **Build:** Schema `night_audit_run` and `night_audit_step`, and `business_day` status transitions. Pre-check queries (pending arrivals, due-outs, open balances on house folios, pending intents) with resolve links and acknowledgement. Night audit page.
- **Tests:** pre-check queries against fixtures, acknowledgement recorded.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.9)". Acknowledgements are their own append-only table, `night_audit_ack`, per business date and item. `business_day` moves forward only, under a trigger, through `advanceBusinessDay`, which Unit 4.10 will call. The run and step tables are created but nothing writes them yet. The page has no Start button until 4.10.
- **Done when:** the gate passes.

### Unit 4.10 — Night audit job
- **Depends on:** 4.9, 4.7, 3.2 · **Covers:** FR-14.2, FR-14.4, FR-6.5, ADR-018
- **Build:**
  - Start action → run `pending`, day `auditing`, outbox event.
  - Worker handler executes steps 1–6 (ARCHITECTURE §7.3), each idempotent and recorded. The final close step is one atomic transaction (close day, advance the date, open the next day, generate HK tasks).
  - Progress UI (polling) and retry from the failed step.
- **Tests:**
  - Integration: full audit on fixtures (postings, taxes, stats, date advanced).
  - **Crash-resume test:** throw mid step 2, retry, no duplicate postings.
  - Postings on a closed day are rejected.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.10)". Each step is its own `night_audit.step` job, run in a savepoint: a failure is recorded on the step and run, and retry resumes there. Postings are paused while the day is `auditing` (`SF002`), except the audit's own. `daily_stat` is created here, not in 4.11. Step 6 records that it ran until 4.11 adds the exports. The E2E runs the real worker and needs a Clerk test user and Redis.
- **Done when:** the gate passes. **E2E:** book → check-in → audit → check-out with an invoice.

### Unit 4.11 — Scheduled audit & core reports/exports
- **Depends on:** 4.10 · **Covers:** FR-14.3, FR-14.5, FR-12.3 (reports)
- **Build:** Scheduler tick for `night_audit_time` (property-local, handles the +05:45 offset). Schema `daily_stat` (written by audit step 4; *created in Unit 4.10*). Report pages (daily revenue, occupancy/ADR/RevPAR, arrivals and departures, in-house, payments by method, tax summary, trial balance) with date pickers. Export job to CSV/XLSX in S3 with a download link.
- **Tests:** scheduler due-calculation unit tests across timezones, report queries, export job integration.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 4.11)". One tick per minute queues each due property once per day (dedupe key). A scheduled run auto-acknowledges open pre-checks and records how many. Exports need S3 and use a dependency-free CSV/XLSX writer. Step 6 exports four reports per closed day. The audit log extract (FR-14.5) is deferred: it has no read permission yet.
- **Done when:** the gate passes.

---

## Phase P5 — Restaurant & Kitchen (KOT)

> Room-service dining in the MVP (PRD M20, ARCHITECTURE §6.3 "Restaurant", §7.4, ADR-026). Units follow the P1 UI rule (impeccable audit and polish). Staff screens are *Operate* mode. The guest QR menu is also *Operate* mode on a phone (a task screen, not marketing), so `design-taste-frontend` does not apply.

### Unit 5.1 — Restaurant roles & permissions
- **Depends on:** 0.5 · **Covers:** FR-20.1
- **Build:** A migration adding `kitchen_staff` and `waiter` to `property_role` (`ALTER TYPE … ADD VALUE`, on its own). `PROPERTY_ROLES`, `PERMISSIONS` (`menu.read`, `menu.manage`, `menu.availability`, `room_qr.manage`, `kot.read`, `kot.order`, `kot.prepare`, `kot.cancel`, `kot.deliver`) and `ROLE_PERMISSIONS` in `src/server/rbac.ts`. Move the pending table from PRD M20 into the PRD §3 matrix (KIT and WTR columns) and add them to `COLUMN_ROLES` in `rbac.test.ts`. GM and org admin can grant both roles (`grantableRoles`). Role names and descriptions in `en`/`ne` on the staff page.
- **Tests:** PRD §3 parity, `grantableRoles` for the new roles, staff page role picker (UI).
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 5.1)". Migration `0058` adds the enum values. Kitchen and waiter users have no screen of their own until 5.6/5.7; the property home shows them only the property name.
- **Done when:** the gate passes.

### Unit 5.2 — Menu catalog
- **Depends on:** 5.1, 4.1 · **Covers:** FR-20.2
- **Build:** `features/restaurant` with schema `menu_category` and `menu_item` (custom migration: RLS, `tenant_isolation`, grants SELECT, INSERT, UPDATE). Services: save category; save item (charge code must be active and category `fnb`; price through `toMinor`; prep minutes 0–240); set availability; deactivate. Actions `menu.category.save`, `menu.item.save` (`menu.manage`) and `menu.item.availability` (`menu.availability`). Page `/dashboard/[propertySlug]/settings/menu`: categories and items in hairline tables, side-sheet editor, quick "sold out" toggle.
- **Tests:** isolation (RLS file), validation (non-`fnb` code, price decimals), kitchen staff may toggle availability but not edit prices, UI.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 5.2)". Actions are split create/update/set-active per table, as on the rooms page, plus `menu_item.set_availability`. Migrations `0059` (tables) and `0060` (RLS). The nav link "Menu" shows for `menu.read`.
- **Done when:** the gate passes.

### Unit 5.3 — Room QR codes & public guest menu
- **Depends on:** 5.2, 1.1 · **Covers:** FR-20.3, ADR-026 (token resolution)
- **Build:** Schema `room_qr`, backfilled for existing rooms and created with each new room (through `@/features/inventory`). Custom migration: RLS, grants, and the `SECURITY DEFINER` function `stayflo_resolve_room_qr(token)`. Rotate action `room_qr.rotate` (`room_qr.manage`). Printable QR sheet per room or for all rooms (`uqr` SVG, room number under each code). Public read-only page `/[locale]/r/[token]` in the `(guest)` group: categories, items with price, veg mark and waiting time, the applicable taxes stated from the charge codes' tax rules, `en`/`ne` switch. One neutral "ordering isn't available" state for an unknown or rotated token, an inactive room, or no checked-in stay.
- **Tests:** resolver returns nothing for another tenant's or a rotated token, rotation invalidates the old code, backfill covers every room, public page UI at 390 px in `en` and `ne`.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 5.3)". Codes come from a trigger on `room` (not the inventory service), so imports get them too. Adds `withAnonymous()` for the resolver call. Migrations `0061` and `0062`. Staff page `/settings/room-qr`. Until 5.5 the guest page says to call reception to order.
- **Done when:** the gate passes.

### Unit 5.4 — Kitchen orders & staff room-service orders
- **Depends on:** 5.2, 2.7 · **Covers:** FR-20.5 (KOT numbering), FR-20.7 (staff orders)
- **Build:** Schema `kot_sequence`, `kitchen_order` and `kitchen_order_item`, with the triggers (terminal orders frozen; only `posting_id` set once on items). `placeOrder` service: the stay must be `checked_in` and cover the business date, items active and available; locks `kot_sequence`, snapshots name, charge code and price. Action `kot.order` (idempotent). A "Room service" side sheet on the in-house reservation and the front-desk in-house list. Check-out guard: refused while the stay has orders that are neither delivered nor cancelled (the check-out screen lists them). `@/features/restaurant` exports `openOrdersFor(reservation)` for that guard.
- **Tests:** KOT numbers consecutive under concurrency (`*.pg.test.ts`), refused for a room that isn't checked in, snapshot survives a price change, check-out guard, isolation.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 5.4)". Action `kitchen_order.place`. `orderingStay()` and `placeOrder()` are shared with 5.5. The board shows the button through a generic `tools` prop. Migrations `0063`, `0064`. Waiters can't reach these screens until `/waiter` (5.7).
- **Done when:** the gate passes.

### Unit 5.5 — Guest QR self-ordering
- **Depends on:** 5.3, 5.4 · **Covers:** FR-20.4, ADR-026
- **Build:** Migration adding `guest` to `audit_actor_type`. Schema `guest_access_attempt`. `src/server/guest-action.ts` (`guestAction()`: token → cookie or verification → rate limit → Zod → idempotency → `withTenant` guest context → audit → outbox). Last-name verification and the signed cookie (key from `KeyringEnv`; expires with the stay). Guest flow on `/r/[token]`: verify once, cart with quantities and notes, estimated total with taxes, submit, then order status (placed, preparing, ready, delivered) with refresh, and cancel while `placed`. `RATE_LIMITED` error code with a retry time, translated.
- **Tests:** wrong name, lockout after the limit and recovery after the window, cookie for another room or a checked-out stay is ignored, token from another tenant, idempotent submit, audit row with `actor_type = guest`, guest cancel only while `placed`, guest UI.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 5.5)". Migrations `0065`, `0066`. Actions `verifyGuestStay`, `kitchen_order.guest_place` and `kitchen_order.guest_cancel`. The cookie expiry has a 12-hour floor because the business date can lag the clock. A verify refused during a lockout isn't recorded. The estimated total is computed in the browser.
- **Done when:** the gate passes.

### Unit 5.6 — Kitchen display (KDS)
- **Depends on:** 5.4 · **Covers:** FR-20.5
- **Build:** Page `/dashboard/[propertySlug]/kitchen` (`kot.read`): lanes for placed, preparing and ready; each ticket shows the KOT number, room, guest name, items with quantities and notes, and elapsed time against the order's estimate (the longest item prep time), turning to the warning colour when late. Refresh every 5 s; a new KOT plays a short sound (enabled by a first tap) and shows a count in the tab title. Keyboard: arrows to move between tickets, Enter to advance, `C` to cancel. Actions `kot.start`, `kot.ready` (`kot.prepare`) and `kot.cancel` (reason required), all conditional on the expected status.
- **Tests:** legal and illegal transitions (including two cooks advancing one ticket), cancel needs a reason, a waiter can't advance tickets, UI (lanes, late state, alert after a new order).
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 5.6)". No migration. Actions are named `kitchen_order.start`, `kitchen_order.ready` and `kitchen_order.cancel`. The estimate uses current menu prep times. Elapsed time uses the database clock. New colour token `--overdue` (Overdue Amber) for late tickets only.
- **Done when:** the gate passes.

### Unit 5.7 — Waiter delivery & folio posting
- **Depends on:** 5.6, 4.10 · **Covers:** FR-20.6, FR-20.7
- **Build:** Migration adding `restaurant` to `posting_source` and recreating `folio_posting_source_unique` to include it. `folio.postRestaurantCharges` (exported from `@/features/folio`; one charge per charge code to window 1, routing and taxes, `source_ref = kot:<order>:<charge_code>`). Action `kot.deliver`: lock, `ready → delivered`, post, set item `posting_id`, audit, all in one transaction. Page `/dashboard/[propertySlug]/waiter` (phone first): ready orders with room and items, alert on new ones, one-tap Delivered. The night-audit pre-check "open kitchen orders" (FR-14.1). Worker scheduler pruning `guest_access_attempt` older than 7 days.
- **Tests:** exactly one set of postings when two waiters deliver at once, FOOD 1,000 → 1,000 / 100 / 143, food and beverage posted as separate charges, routing to another window, `SF002` while the day is auditing rolls the delivery back, the pre-check lists and acknowledges open orders, UI. **E2E:** check in → scan QR → order → kitchen ready → deliver → folio lines.
- *As built:* see ARCHITECTURE §7.1 "As built (Unit 5.7)". The index is not a recreated `folio_posting_source_unique` but a new partial unique index on `source_ref LIKE 'kot:%'`, because an enum value can't be used in the migration transaction that adds it. The action is named `kitchen_order.deliver`. Delivery posts on the current business date. The waiter and kitchen screens share a `useLiveTickets` hook. The E2E needs the Clerk test user and `ENCRYPTION_KEY`.
- **Done when:** the gate passes.

---

## Phase P6 — Data Migration Engine

### Unit 6.1 — Import batch, upload & parse
- **Depends on:** 0.7, 2.7 (storage) · **Covers:** FR-15.1, ADR-019
- **Build:** Schema `import_batch` and `import_row`. Presigned upload with size and MIME limits. Outbox `import.parse` → worker streams CSV (papaparse) or XLSX (exceljs) into `import_row.raw` in chunks. Imports list and detail page with status.
- **Tests:** parser integration for CSV and XLSX fixtures (encoding and BOM, empty rows), the 50k-row limit.
- **Done when:** the gate passes.

### Unit 6.2 — Column mapping & templates
- **Depends on:** 6.1, 5.2 · **Covers:** FR-15.2
- **Build:** Schema `import_template`. Target field catalogs per entity (rooms, guests, reservations, menu items) with Zod row schemas. Menu items (FR-15.1, ARCHITECTURE §7.2): `category` (matched case-insensitively, created if missing), `charge_code` (by code, category `fnb` only), `price` decimal → bigint minor units with `toMinor` for the property currency, `avg_prep_minutes`, `is_veg` (yes/no/1/0/veg/non-veg), optional `code`, `name_ne`, `description_ne`. Auto-suggest by header similarity. Transforms: date formats including BS→AD (0.8), phone normalization (+977), name split. Mapping UI with a preview of the first 20 rows. Save and apply templates.
- **Tests:** auto-suggest, transforms unit tests (including price decimals → minor units for NPR), template round-trip.
- **Done when:** the gate passes.

### Unit 6.3 — Staging validation & dry-run report
- **Depends on:** 6.2, 2.2 · **Covers:** FR-15.3
- **Build:** Outbox `import.validate` → worker maps and validates each row (Zod, reference lookups: room type codes, existing guests by email or phone, availability dry run for reservations without writing; for menu items, charge codes that exist and are `fnb`, a `code` duplicated in the file or already at the property, too many price decimals, and categories that will be created). Report UI: valid, invalid and warning counts, a filterable row table, and a downloadable error CSV.
- **Tests:** validation fixtures (bad dates, unknown room type, overlapping reservations within the file; menu items with an unknown or non-`fnb` charge code, a duplicate code, and `12.345` as an NPR price).
- **Done when:** the gate passes.

### Unit 6.4 — Chunked commit & batch rollback
- **Depends on:** 6.3, 5.4 · **Covers:** FR-15.4, FR-15.5
- **Build:** Commit job in chunks of 200 using the domain services (room types/rooms, guests, reservations, menu categories then menu items), with `import_batch_id` tagging, `target_id` recorded, and an idempotent chunk key. Progress UI. Rollback job: reference check under lock, then reverse-order deletes and inventory release, or a blocking report. Menu items: blocked when any `kitchen_order_item` references one of the batch's items; otherwise items, then the categories the batch created and nothing else uses, are deleted. Decide here how `stayflo_app` deletes rows that the app itself never deletes (`room_type`, `room`, `menu_category`, `menu_item` have no DELETE grant) and record it in ARCHITECTURE §7.2.
- **Tests:** commit is idempotent on retry, rollback succeeds when untouched, rollback is blocked after a check-in, inventory is restored after rollback, menu rollback is blocked once an imported item is on a kitchen order.
- **Done when:** the gate passes. **E2E:** import guests CSV → commit → rollback.

---

## Phase P7 — SaaS Platform & Launch

### Unit 7.1 — Plans, limits, BillingProvider seam
- **Depends on:** 0.6 · **Covers:** FR-16.1–16.3, ADR-016
- **Build:** Schema `plan` (seeded) and `subscription` (trial created on org mirror). `assertWithinLimits()` in property and room creation. Suspended-tenant guard in `action()` (`TENANT_SUSPENDED`). The `BillingProvider` interface with a `ManualBillingProvider`. Billing and usage page.
- **Tests:** limit enforcement, suspended tenant is read-only.
- *Built early:* the suspended-tenant guard (`assertOrgActive()` in `action()` and `guestAction()`, `TENANT_SUSPENDED`, the read-only banner; ARCHITECTURE §8.4), with tests.
- *Built:* plans seeded by migration, the trial trigger, `assertWithinLimits()` in property and room creation and reactivation (`PLAN_LIMIT`), the `BillingProvider` seam with the manual provider, and `/dashboard/billing` (ARCHITECTURE §8.5). Subscription status has no `suspended`: suspension stays on the organization. Feature flags exist as `plan.features` but are empty, as every plan has every module.
- **Done when:** the gate passes.

### Unit 7.2 — Onboarding wizard
- **Depends on:** 7.1, 4.1, 1.4 · **Covers:** FR-1.1, FR-1.3
- **Build:** A multi-step wizard after org selection: property → room types → rooms → base rate → taxes review → done (offers CSV import). It resumes from the first incomplete step.
- **Tests:** E2E: new org to a bookable property in a single flow.
- *Built:* `/dashboard/setup` (ARCHITECTURE §8.6). A new organization lands there from Clerk's org creation, and an admin with no properties is sent there from `/dashboard`. The wizard reuses the property, room type and bulk room forms and actions; the base rate step (`onboarding.set_base_rate`) creates `BAR` when the property has no base plan and prices it to the horizon; the taxes review (`onboarding.complete`) sets the new `property.onboarded_at`. Progress is read from the property's data, so setting things up on the regular pages counts too. Unfinished properties show a banner on their home page. The E2E needs the Clerk test user to be an org admin.
- **Done when:** the gate passes.

### Unit 7.3 — Super-admin, DLQ, impersonation
- **Depends on:** 7.1, 0.7 · **Covers:** FR-17.1–17.4, ADR-020
- **Build:** `requirePlatform()`. The `/[locale]/admin` route group (tenant list and detail, plan change, suspend, trial extension, job dashboard with retry). An impersonation reason dialog (Clerk actor tokens) and a banner. `action()` blocks restricted permissions when the `act` claim is present and records the impersonator.
- **Tests:** a non-platform user gets 404, restricted actions are blocked under impersonation, DLQ retry re-enqueues with the same key.
- *Built early:* `requirePlatform()`, `platformAction()`, the `/admin` route group and the job dashboard with retry (`/admin/queues`, ARCHITECTURE §8.2), with tests for the 404, superadmin-only writes and same-key retry. Also built early: the overview and storage settings (§8.3), organization list and detail with suspend, reactivate and Clerk re-sync, user search, and the platform audit log (§8.4). *Built (rest):* plan change and trial extension side sheets with usage on the tenant detail, the group's recent failed jobs, "Sign in as" with a required reason (Clerk actor token, audited before the link is made) and the impersonation banner with End session, and Sentry for dead jobs in the worker (ARCHITECTURE §8, §8.4). Impersonation needs to be enabled on the Clerk instance.
- **Done when:** the gate passes.

### Unit 7.4 — White-label branding
- **Depends on:** 4.8 · **Covers:** Domain 1 (white-label basics)
- **Build:** `organization.branding` (logo upload, primary color, invoice footer) used on invoices, registration cards and the dashboard header. Settings page.
- **Tests:** branding rendered on the invoice print view.
- *Built:* `/dashboard/branding` (ARCHITECTURE §8.7) for org admins (new permission `org.branding.manage`). Logo (private object, type checked from its bytes), colour (≥ 4.5:1 on white) and invoice footer. Used on invoices, credit notes and their PDFs, registration cards (logo and colour) and the dashboard header (logo). The colour is printed only, never used in the staff UI (DESIGN.md).
- **Done when:** the gate passes.

### Unit 7.5 — StayFlo marketing site
- **Depends on:** 0.1 · **Covers:** FR-19.1
- **Build:** Replace the marketing templates with StayFlo content (hero, features by module, pricing from the `plan` table, FAQ, contact) in `en` and `ne`. SEO metadata, sitemap and robots updates.
- **Tests:** existing E2E sanity and visual updated.
- **Done when:** the gate passes. **MVP complete.**
- *Built:* hero, modules, Nepal and integrity sections were already StayFlo copy (commit b74e0d7). Added pricing read from the `plan` table through `withAnonymous` (`getPublicPlans`; falls back to a support email when the database can't be read), FAQ on the trial and payment, a contact block in the close, and nav and footer links. SEO: `metadataBase`, canonical and `hreflang` alternates (with `x-default`), OpenGraph and Twitter tags, schema.org `SoftwareApplication` with one offer per plan, a sitemap of `/` and `/ne` that name each other, and robots that disallow the private routes (dashboard, admin, onboarding, sign-in and sign-up, guest QR, payment returns, API) in both locales. `getI18nPath('/', 'ne')` now gives `/ne`.

---

## Phase P8 — International readiness

### Unit 8.1 — Markets: INR, India and international properties; StayFlo without the Nepal theme
- **Depends on:** 7.5 · **Covers:** FR-1.3, FR-18 (both reworded in this unit), FR-19.1
- **Why:** StayFlo is built Nepal-first, and Nepal is hardcoded as the only market: the property defaults (`NPR`, `Asia/Kathmandu`, the `nepal` fiscal calendar), the seeded taxes (10% service charge and 13% VAT), the 9-digit PAN, `+977` phone normalization, BS dates everywhere, and a marketing site titled "HMS Nepal". This unit makes the country a per-property setting: Nepal becomes one market among others, India is the second, and any other country works with neutral defaults.
- **Build:**
  - **Market registry** (pure, shared by the app and worker, e.g. `src/utils/markets.ts`). `NP`, `IN` and `OTHER`, each giving:
    - the default currency: `NPR`, `INR`, or any ISO 4217 code for `OTHER`;
    - the default timezone: `Asia/Kathmandu`, `Asia/Kolkata`, or the browser's zone for `OTHER`;
    - the fiscal calendar;
    - the tax template;
    - the tax ID label and format: PAN (9 digits), GSTIN (15 characters, checksum-validated) or a free-text Tax ID;
    - the phone country code used for normalization (`+977`, `+91`, none);
    - whether BS dates are shown (NP only).
  - **Schema** (`tenancy/schema.ts` + migration):
    - `property.country` (ISO 3166-1 alpha-2, `NP`/`IN`/other). The migration backfills `NP` for existing rows, then drops the column defaults for `currency`, `timezone` and `fiscal_calendar`; the create form fills them from the chosen market.
    - `fiscal_calendar` gains `april` (1 April–31 March; India).
    - `vat_pan` becomes `tax_id`, validated by the market's format.
    - Currency stays fixed after creation (ADR-009).
  - **Property form and onboarding** (Unit 7.2 wizard): country first. Choosing it fills currency, timezone and fiscal calendar, each still editable at creation. The tax ID field's label and validation follow the country.
  - **Taxes** (`accounting/template.ts`): the template becomes per market.
    - **NP:** unchanged (SC 10% then VAT 13%, compound).
    - **IN:** GST as CGST + SGST halves (accounts `2120`/`2130`, "CGST payable"/"SGST payable"), with room slabs from the tax rule's price per night (≤ ₹7,500: 5% total; above: 18%) and F&B at 5%; no service charge seeded. **Confirm current GST rates with an Indian CA before release**; they are data, editable in Tax settings.
    - **OTHER:** one editable `VAT` code at 0% that the property sets itself.
    - Intra- vs inter-state IGST is out of scope (hotel stays are taxed where the property is, so CGST + SGST applies).
  - **Fiscal year** (`utils/fiscal-year.ts`): `april` labels (`2026-27`) for invoice series, reports and the period lock.
  - **Dates:** `<DualDate>` and the BS columns show BS only for NP properties. Every other place uses AD, in the property's locale format.
  - **Invoices** (`invoicing/document.ts`):
    - The PAN label follows the market (PAN / GSTIN / Tax ID).
    - Amount in words uses the existing `INR` entry. Currencies without an entry omit the line instead of failing.
    - The heading is "Tax invoice" in every market.
  - **Guests and imports:** phone normalization uses the property's market code instead of always `+977`. Numbers that already have a `+` are left as they are.
  - **Payments:** gateways already declare their currencies (Khalti and Fonepay: `NPR`). Settings → Payments lists only the gateways for the property's currency. Cash, card terminal and bank transfer work in every currency. An Indian gateway (e.g. Razorpay) is a later unit.
  - **Money display:** `formatMoney` uses Intl for symbols and grouping per currency: ₹ and lakh grouping for INR, and NPR unchanged. `रु.` and Devanagari digits stay for `ne`.
  - **Remove the Nepal theme** (marketing and copy, en and ne):
    - Hero h1 "HMS Nepal" becomes a market-neutral title naming the category ("Hotel management for hotels and hotel groups").
    - The `Nepal` section becomes `Markets` ("Local where your hotel is": Nepal and India, each with its currency, taxes, calendar and language).
    - The nav item "Made for Nepal" becomes "Markets".
    - The FAQ "Nepali requirements" item becomes "Which countries does StayFlo support?".
    - Meta description, OpenGraph and schema.org lose "built for hotels in Nepal".
    - Pricing keeps the NPR plan table, plus one line: "Billing in INR or another currency: contact us".
    - Staff-screen copy that assumes Nepal (`Guests.phone_hint`, `PropertyForm` fiscal options, `SetupPage.property_intro`, `AdminOrgs.period_end_hint`) follows the property's market.
    - The Nepali UI language stays: it is a language, not the theme.
  - **Docs:**
    - PRODUCT.md: "launching in Nepal, built for any market", and principle 3 reads "Local by market".
    - PRD: FR-1.1 and FR-1.3 use market defaults, FR-18 becomes "Localization & markets", and M13 drops "Nepal" from its title.
    - ARCHITECTURE: ADR-009 (no NPR default), plus a new ADR-029 "Markets as per-property country packs".
    - Update the e2e and visual specs for the new h1.
- **Out of scope** (left on the Phase 2 roadmap): plan prices and StayFlo billing in INR or other currencies (the Stripe Billing adapter); Indian payment gateways; e-invoicing (IRN) and GST return exports; Hindi or other UI languages; FX across properties (group consolidation).
- **Tests:**
  - Market registry: defaults, GSTIN checksum and PAN format.
  - `april` fiscal-year labels and boundaries (31 March / 1 April in `Asia/Kolkata`).
  - The IN tax template: a ₹7,000 and a ₹9,000 room night post 5% and 18% as CGST + SGST lines, and an F&B charge posts 5%.
  - Integration: creating an IN property seeds the IN accounts, taxes and charge codes, and an INR folio posts, settles and invoices end to end with a GSTIN on the document. The migration backfills `NP`, and existing NP properties are unchanged (same taxes, BS dates, PAN).
  - Phone normalization per market.
  - UI: the property form fills defaults from the country, and BS is hidden for an IN property.
  - e2e: new homepage h1 in en and ne, and no "Nepal" in the hero, nav or meta.
- **Done when:**
  - An Indian hotel can be created and run end to end in INR with GST, an April–March fiscal year and GSTIN invoices.
  - An `OTHER` property works with its own currency, timezone and taxes.
  - Every existing Nepal property behaves exactly as before.
  - The public site no longer presents StayFlo as Nepal-only.
  - The gate passes, with `check:i18n` and the design workflow (`/impeccable audit` and `polish` on the marketing page and the property form).
- *Built:* `src/utils/markets.ts` (`MARKETS`, `marketOf`, GSTIN checksum, `taxIdError`) and `utils/countries.ts` (moved from guests). Migration `0084` adds `property.country` (backfilled `NP` by its default) and the `april` calendar, and renames `vat_pan` to `tax_id`. Migration `0085` lets `invoice.buyer_pan` hold any market's tax ID. `TenantContext.country`; per-market `ACCOUNTING_TEMPLATES`; tax IDs checked by `withTaxIdCheck` on the client and `checkTaxId` in the services. Invoices snapshot `seller.taxIdKind` and mark the output taxes. Phones are normalized by the property's (or the group's single) country. Settings → Payments lists only the gateways for the currency. `formatMoney` groups by thousands outside the lakh currencies and prints `₹` for INR. The marketing site has a neutral h1, a Markets section (Nepal and India folios side by side) and AD dates in its specimens. ADR-029. *Deviations:*
  - **The DB column defaults stay** (`NPR`, `Asia/Kathmandu`, `nepal`, now also `country 'NP'`). They are one consistent Nepal property for rows written outside the app, and 51 test fixtures insert properties through them. The app always sends all four, and `CreatePropertyInput` has no defaults.
  - **`OTHER` seeds no tax**, rather than a 0% VAT: `tax_code.rate_bps` must be 1–10000. The accountant adds the property's taxes in Tax settings.
  - **`money.ts` stays non-Intl** (ARCHITECTURE §11: server, browser and invoices must agree, and test browsers lack locale data). Grouping and symbols are a small table.
  - **Column names `buyer_pan` and `payee_pan` are kept** (append-only invoice rows, and no rename of applied data). They hold the market's tax ID.
  - **The country is fixed after creation**, like the currency: it decides the seeded taxes and the tax ID's format.

---

## Phase 2 — Distribution, compliance, finance depth

Phase 2 follows the MVP (P0–P8). The order below is the priority order: **the OTA channel manager first (P9)**, then the direct booking site (P10), compliance and finance (P11), commercial tools (P12), and reporting at scale (P13). Each phase can start once its own dependencies are done; P10–P13 don't depend on P9 unless a unit says so. The PRD backlog (§6, Phase 2) has no FR numbers yet. Each unit adds its FRs to the PRD as it is built.

## Phase P9 — OTA channel manager (priority)

StayFlo connects to OTAs (Booking.com, Expedia, Agoda and others) through **one channel-manager aggregator**, not one integration per OTA. The aggregator handles OTA certification, content and per-OTA quirks. StayFlo pushes availability, rates and restrictions (ARI) and pulls reservations. The rule from ARCHITECTURE §7 still holds: inventory is guaranteed by the database, so an OTA booking can never oversell silently. A booking that doesn't fit is held for a person to decide.

### Unit 9.1 — Channel provider seam, partner decision and connection
- **Depends on:** 8.1, 4.5 (the `property_secret` pattern) · **Covers:** PRD §6 "OTA channel manager"; new FR-21.1
- **Why:** every later P9 unit needs one interface to the aggregator, credentials stored safely, and a fake adapter that lets tests run without a partner account.
- **Build:**
  - **ADR-030 "One channel-manager aggregator behind a `ChannelProvider` seam".** Compare at least Channex, STAAH and SiteMinder on:
    - API completeness (ARI push, booking webhooks with revisions, room and rate catalogue reads);
    - coverage of the OTAs Nepal and India hotels use;
    - sandbox access, pricing per property, and certification effort.
    Record the choice. The code depends on the interface only, so switching partner is a new adapter.
  - `features/channels`, with a `ChannelProvider` interface modelled on `PaymentProvider` (ADR-012):
    - `listCatalog(connection)` returns the channel's rooms and rates for mapping;
    - `pushAri(connection, batch)` returns a per-item result;
    - `fetchBookings(connection, since)` and `parseWebhook(request)` return normalized booking revisions;
    - `ackBooking(connection, id, revision)`;
    - `currencies` and `rateLimit` declare what the provider takes.
  - A **fake adapter** (`provider: 'fake'`), in-memory and deterministic, for tests, e2e and demos. It can be switched on only in test mode.
  - The chosen partner's adapter: auth, catalogue read and a connection health check only. ARI and bookings come in 9.3 and 9.4.
  - Schema `channel_connection`: `org_id`, `property_id`, `provider`, `status` (`draft` | `active` | `paused` | `error`), `test_mode`, `partner_property_id`, `last_ok_at`, `last_error`. Credentials go in `property_secret` (AES-256-GCM, bound to property and name). Apply RLS, the `tenant_isolation` policy, grants, and add it to the isolation tests.
  - Permission `channel.manage` (GM and org admin), added to the PRD §3 matrix and `rbac.ts`.
  - Actions `channel.connect`, `channel.pause`, `channel.resume` and `channel.disconnect`, each audited. Disconnecting stops ARI pushes and keeps the booking history.
  - UI: Settings → Channels (Operate mode). A side sheet to connect (partner property ID and API key, test mode), a connection status row and "Test connection". Strings in en and ne.
- **Out of scope:** mapping (9.2), pushes (9.3), bookings (9.4).
- **Tests:** adapter tests with a mocked HTTP layer; credentials never returned to the client; RLS isolation of `channel_connection`; permission matrix; the fake adapter refused outside test mode.
- **Done when:** a property can connect to the partner's sandbox and to the fake channel, see the connection healthy, and disconnect. The gate passes, with the design workflow on Settings → Channels.
- *Built:* ADR-030 accepted with **Channex** (compared with STAAH and SiteMinder; reasons in the ADR). `features/channels`: `ChannelProvider` (connection check and catalogue read), the Channex adapter (API v1, staging and production hosts, paging) and the fake adapter; `channel_connection` (migrations `0086`, `0087` with RLS and no DELETE grant); actions `channel.connect`, `channel.test`, `channel.disconnect`; permission `channel.manage` (GM and org admin, PRD §3); Settings → Channels. The key and partner property are checked with the partner before anything is saved, and a partner property in another currency is refused. ARCHITECTURE §6.3, §5.3 and §7.5 "As built (Unit 9.1)". *Deviations:*
  - **Pause and resume move to 9.2.** A connection can't be `active` until it has mappings, so there is nothing to pause yet. The statuses exist in the enum so 9.2 needs no enum migration.
  - **The partner is called inside the action's transaction** (a 15 s read), as the payment gateways are, so that a refused key is never stored. ARCHITECTURE goal 6 now says setup steps may make short partner reads; sync traffic stays in the worker.
  - **The interface has only what 9.1 uses.** `pushAri`, `fetchBookings`, `parseWebhook` and `ackBooking` are added by 9.3–9.4 with their callers, rather than declared unused now.

### Unit 9.2 — Room type and rate plan mapping
- **Depends on:** 9.1 · **Covers:** FR-21.2
- **Build:**
  - Schema `channel_mapping`: `connection_id`, `room_type_id`, `rate_plan_id` (null for a room-only mapping), `channel_room_code`, `channel_rate_code`, `occupancy` (the price per occupancy the channel expects), `markup_bps` (signed, 0 by default), `active`. Unique per connection and channel codes. Composite FKs, RLS, grants.
  - A mapping service that reads the channel catalogue (`listCatalog`) and saves mappings. It refuses:
    - a rate plan whose currency is not one the channel takes;
    - two StayFlo plans mapped to one channel rate;
    - a derived plan mapped without its parent being pushable.
  - The channel price is the StayFlo price per night with the markup applied: `percentOf`, rounded half away from zero (`money.ts`). Markups cover OTA commission without a second rate grid.
  - UI: a mapping table per connection. Channel rooms and rates sit on the left, StayFlo room types and plans in selects on the right. Unmapped rows and catalogue items that disappeared on the channel are flagged. "Refresh catalogue" reloads the channel's list.
  - Activating a connection needs at least one mapped room type with a plan.
- **Tests:** markup arithmetic in minor units; mapping validation; catalogue drift (a code removed on the channel shows as broken, not deleted); UI test of the mapping sheet.
- **Done when:** every room type and plan the hotel sells online can be mapped, and an incomplete mapping is visible before going live. The gate passes, with the design workflow.
- *Built:* `channel_mapping` (migrations `0088`, `0089`; RLS, DELETE granted because mapping is configuration) and the catalogue on `channel_connection`; `mappingProblems` and `channelPrice` in `features/channels/model.ts`; actions `channel.refresh_catalog`, `channel.save_mapping`, `channel.set_status`; the mapping sheet and Start/Pause on Settings → Channels. ARCHITECTURE §6.3 and §7.5 "As built (Unit 9.2)", PRD FR-21.2. `percentToBps`/`bpsToPercent` moved from the rates model to `src/utils/money.ts` (rates re-exports them) so channels can use them without crossing the feature boundary. *Deviations:*
  - **Start and pause are one action, `channel.set_status`,** and carry the pause/resume moved here from 9.1. Starting needs a sold rate and a connection not in `error`.
  - **The catalogue is a `jsonb` column on the connection,** not a table: it is read whole, replaced whole and only drives the sheet and drift flags.
  - **One mapping row per channel rate,** with `occupancy` as the guests its price is quoted for. A channel rate offering several occupancies gets the other prices in 9.3 from the plan's extra-adult amounts.
  - **The markup range is −50 % to +100 %** (DB CHECK and input), not open-ended.
  - **A room row is required for each sold rate,** and a room type can be sold as only one channel room (a unique index), so a room's availability is never pushed twice.

### Unit 9.3 — ARI push (availability, rates, restrictions)
- **Depends on:** 9.2, 0.7 (outbox) · **Covers:** FR-21.3, and a new NFR "OTA sync latency" (p95 under 60 seconds)
- **Why:** an OTA sells what StayFlo last told it. Stale availability is how hotels get overbooked.
- **Build:**
  - **Change capture through the outbox.** Topic `ari.changed {propertyId, roomTypeId?, ratePlanId?, from, to}` is emitted inside the business transaction by every service that changes what is sellable:
    - reservation create, modify, cancel and no-show;
    - inventory allowance edits and materialization, room blocks;
    - rate grid and restriction edits;
    - rate plan activation.
    No feature calls a channel directly (rule 8).
  - **Coalescing.** `channel_ari_dirty` (`connection_id`, `room_type_id`, `rate_plan_id`, `stay_date`, `dirty_since`, unique per key). The `ari.changed` handler upserts dirty rows for every active connection. A debounced `channel.push` job per connection (about 5 seconds after the first change) reads the dirty rows, computes current values, pushes one batch within the provider's rate limit, and deletes the rows it pushed. A row dirtied again during the push stays dirty, because the delete compares `dirty_since`.
  - **Values computed at push time, never from the event:**
    - availability = `room_type_inventory` sellable for the date (pooled across channels; no per-channel allotments in MVP);
    - the rate for each mapped plan and occupancy, with the markup;
    - restrictions (`min_los`, `max_los`, CTA, CTD, stop sell);
    - closed when the connection is paused or the plan inactive.
  - The push horizon is the property's inventory horizon (default 365 days).
  - **Full resync:** action `channel.resync` and a nightly job push the whole horizon, which repairs anything a partner lost.
  - `channel_sync_log` records each batch: items, accepted, rejected with the partner's reason, duration. It is pruned after 30 days. Rejections set the connection to `error` with the message shown in Settings.
  - Retries with backoff on transient errors. A permanent error goes to the dead-job list (Unit 7.3) and Sentry. Handlers are idempotent (`job_run`).
- **Tests:**
  - Each listed service emits `ari.changed` in its transaction: a rolled-back booking emits nothing.
  - Coalescing: 50 edits to one date make one pushed item, and an edit during a push is pushed next time.
  - Values: a booking lowers the pushed availability, stop sell closes, the markup applies, a paused connection pushes closed.
  - Rate-limit batching and a resync of the whole horizon, both against the fake adapter.
  - A `pg` test: concurrent bookings and pushes never push a count above what the DB holds after commit.
- **Done when:** a change in StayFlo reaches the fake channel and the partner sandbox within the NFR target (p95 under 60 seconds), the resync repairs a wiped channel, and failures are visible per connection. The gate passes.
- *Built:* `channel_ari_dirty` and `channel_sync_log` (migrations `0090`, `0091`), the `channels` queue with `ari.changed`, `channel.push`, `channel.resync`, `channel.sweep` and `channel.resync_all`; `ariGrid` in `features/rates/ari.ts`; `pushAri` on both adapters (the fake keeps what it was sent and enforces the 10-a-minute limit); `features/channels/service/ari.ts`; action `channel.resync`; the last push on the Settings → Channels card. ARCHITECTURE §6.3, §7.5 "As built (Unit 9.3)", §8.1; PRD FR-21.3 and the NFR "OTA sync latency". Tested against the fake channel and Channex request bodies; the partner sandbox run is left for the deploy checklist. *Deviations:*
  - **Debounce 10 s, not about 5 s,** so a connection's pushes stay under Channex's 10 calls a minute per endpoint. A minute sweep queues a push for anything waiting over 30 s.
  - **Availability excludes the overbooking allowance.** Overbooking is a front-desk decision; an OTA should never sell into it.
  - **Push horizon 365 nights** (capped by the 730-night inventory horizon), inside Channex's 500-day limit for a full sync.
  - **`availabilityOnly` on the event**, so bookings and blocks don't re-send prices.
  - **A paused connection is pushed closed once, at pause,** and its changes aren't captured while paused; starting again sends everything.
  - **Transient failures leave no log row** (the job's transaction rolls back and retries); permanent failures and refusals are logged and shown. Dead jobs go to Sentry as for every topic.
  - The listed "inventory allowance edits" emit nothing: the allowance isn't pushed.

### Unit 9.4 — OTA reservation pull: new, modified and cancelled bookings
- **Depends on:** 9.3, 2.3 (modify and cancel), 2.1 (guests) · **Covers:** FR-21.4, FR-21.5
- **Build:**
  - **Intake.** `/api/webhooks/channels/[provider]` verifies the partner's signature, stores the raw message and returns 200 at once. A `channel.poll` job fetches bookings since the last cursor, as a safety net for lost webhooks. Both feed one path.
  - Schema `channel_booking`:
    - `connection_id`, `channel` (the OTA's name, e.g. Booking.com), `channel_booking_id` and `revision`, with a unique key on all three, so a repeated message is a no-op;
    - `kind` (`new` | `modify` | `cancel`) and `payload jsonb` (raw, PII-encrypted at rest like other guest data);
    - `status` (`received` | `applied` | `needs_attention` | `ignored`), `reservation_id`, `error`.
    The table is append-only for revisions; only status fields change.
  - **Apply** (`channel.apply` job, one booking at a time per connection, in revision order). It runs through the existing services as a system actor, with `withTenant` on the connection's tenant, so every inventory rule and the audit trail stay as they are.
    - **new:** match or create the guest by email or phone (`normalizePhone` with the property's country), then create the reservation with source `ota`, `channel_ref` set to the OTA's booking ID, the room type and plan from the mapping, and the nightly prices the OTA sent (a recorded rate override with reason "OTA price").
    - **modify:** use the 2.3 modify path, with the same version and lock rules.
    - **cancel:** cancel with the OTA's fee or none, never the property's own cancellation policy, because the OTA collects it.
  - Acknowledge to the partner only after the apply commits.
  - **Never oversell.** If the DB refuses a new or modified booking (`NO_AVAILABILITY`, an unmapped room or plan, a closed date), the booking becomes `needs_attention` and no inventory is taken. Staff get:
    - a notification on the front-desk dashboard;
    - a "Channel bookings" queue showing the guest, dates, price and reason;
    - resolve actions: book it into another room type (re-quote), book it with an allowance override (the existing `reservation.override_rate` style permission, now `reservation.overbook`, audited with a reason), or reject it.
    A reject isn't sent to the OTA automatically. The queue says to contact the OTA, because most OTAs don't allow a hotel to decline a confirmed booking through the API.
  - **Payment and guarantee:**
    - an OTA-collected booking (prepaid) is marked guarantee `company`, with a house-account style payee for the OTA on window 2, so the stay is billed to the OTA;
    - a hotel-collect booking is guarantee `card` when the partner sends a card token. StayFlo never stores the card number (PCI); only the token reference and last 4.
    - The commission the OTA reports is stored on `channel_booking` for the reconciliation report.
  - Reservation page: the OTA's name and booking ID, and the original payload in a side sheet (masked PII, revealed through the audited PII action).
- **Tests:**
  - Idempotency: the same revision twice creates one reservation, and out-of-order revisions apply in order.
  - New, modify and cancel through the fake channel, end to end.
  - A booking for a sold-out date lands in `needs_attention` with inventory untouched; resolving with an override books it and audits the reason.
  - Signature verification; PII encrypted in `payload`; guest matching by phone and email.
  - A `pg` test: a direct booking and an OTA booking race for the last room, exactly one wins, and the other ends in `needs_attention`.
- **Done when:** OTA bookings from the fake channel and the partner sandbox arrive, change and cancel in StayFlo without staff typing them in, and none can oversell. The gate passes, with the design workflow on the queue.
- **Built (deviations; ARCHITECTURE §7.5 "As built (Unit 9.4)"):**
  - The webhook carries IDs only and just queues a pull of Channex's unacknowledged feed (`/booking_revisions/feed`), so the raw webhook isn't stored. It is checked by a per-connection secret header, not a signature (HMAC would need one account-level key); the tenant comes from the URL, so no `withSystem()` exception. `channel.pull_all` every 2 minutes replaces the cursor-based `channel.poll`: the feed is everything not yet acknowledged.
  - Revisions are acknowledged as soon as they are stored (encrypted), not after the apply: Channex drops the guest's contact on ack, and the stored copy is the source. A refused booking is still received.
  - `channel_booking` is keyed `(connection_id, revision_id)` (Channex's revision IDs are unique); statuses `received | applied | needs_attention | superseded | rejected` (no `ignored`). Reservations link through `channel_booking_room` (one reservation per OTA room), not a `reservation_id` column.
  - The latest revision states the whole booking: older waiting revisions are `superseded`, and applying is state-based, so out-of-order revisions converge.
  - Rate restrictions don't refuse an OTA booking (audited `restrictionsIgnored`); capacity and occupancy do.
  - "Book as another room type" keeps the OTA's price (not a re-quote).
  - Cancellations waive the property's fee (the OTA's own fee isn't sent as an amount).
  - Cards: only the type and last 4 from the partner's masked number; Channex sends full card data only through its PCI hosts, so no token is stored.
  - The reservation page shows the OTA's revisions with their outcomes; the guest's contact from the OTA is revealed (audited) in the queue's side sheet, not on the reservation page.

### Unit 9.5 — Channel dashboard, reconciliation and alerts
- **Depends on:** 9.4, 4.11 (reports) · **Covers:** FR-21.6
- **Build:**
  - Settings → Channels shows each connection's health: last successful push and pull, items waiting, rejections in the last 24 hours, and bookings needing attention. One click reaches the sync log filtered to errors.
  - Alerts: a connection in `error` for more than 15 minutes, or a booking in `needs_attention` for more than 30 minutes, notifies GMs (dashboard banner and the outbox `notification` topic, delivered by email when 10.3's email channel exists) and shows in `/admin` for the platform team.
  - Reports:
    - "Production by channel": room nights, revenue, ADR and commission per OTA and per source, for a date range;
    - "Channel reconciliation": OTA bookings against StayFlo reservations for a month, flagging missing, cancelled-only-on-one-side or price differences. CSV export through `report.export`.
  - Tape chart and reservation list: a channel badge (the OTA's name, `tabular-nums` reference) and a filter by source.
- **Tests:** report figures from seeded bookings in minor units; reconciliation flags each mismatch kind; alert thresholds with a fake clock; the e2e flow: connect the fake channel, map, change a rate, receive a booking, see it on the tape chart.
- **Done when:** a GM can see at a glance whether every channel is in sync, and accounts can reconcile a month of OTA bookings and commission. The gate passes, with the design workflow.
- **Built (deviations; ARCHITECTURE §7.5 "As built (Unit 9.5)"):**
  - Alerts are computed from the data (`channelAlerts`, thresholds in `service/health.ts`), not stored; `channel_connection.error_since`, kept by a trigger, says how long a connection has failed. `channel.alerts` (every 5 minutes) emits one deduplicated `notification` per alert; its handler delivers nothing until 10.3's email channel.
  - The GM banner is the front desk's OTA banner, extended for `channel.manage` holders; `/admin` gets an alert and a table of failing channels and long-waiting bookings across tenants.
  - "Reservation list" is the tape chart's list view: both show the OTA badge (from the new `reservation.channel`) and filter by `?source=`. On the chart, other sources are faded, not hidden.
  - Reconciliation compares each OTA booking's latest revision (arrival in range) with its linked reservations, and also lists OTA-sourced reservations no channel sent (`not_from_channel`). Commission in production by channel is shared over the booking's nights by price.
  - A dev-only `channel.simulate_booking` action (fake channel, non-production) places and pulls a booking in one step, since the fake channel's state isn't shared with the worker; the e2e test uses it. The e2e skips without the Clerk test user, so it was not run here.

## Phase P10 — Direct booking website

### Unit 10.1 — Website content model and templates
- **Depends on:** 7.4 (branding), 8.1 · **Covers:** PRD §6 "Direct booking site"; new FR-22.1
- **Build:**
  - Schema `website` per property: `template`, `published`, `content jsonb` validated by a versioned Zod schema (hero, about, rooms shown, gallery, amenities, policies, contact, SEO title and description, in en and ne).
  - Media in the existing storage targets (ADR-027), resized on upload.
  - Three templates (Persuade mode; load `design-taste-frontend` for these pages only), each rendering only from the content JSON and live room types.
  - Editor: Settings → Website (Operate mode), with a form per section, a draft preview and publish. Action `website.publish`, audited.
- **Tests:** content schema versions and migration; template rendering with missing optional content; the editor UI.
- **Done when:** a property can build and preview a site from a template without code. The gate passes, with the design workflow (marketing rules for the templates).
- **Built (deviations; ARCHITECTURE §7.6):**
  - Tables `website` (one per property; draft `content` and a frozen published copy) and `website_media` (migrations `0097`, `0098` with RLS). Content is version 1 of a Zod schema with an upgrade chain (`migrateContent`) run on every read.
  - Permission: the existing `property.settings.manage` (GM and org admin), not a new one. Five audited actions instead of one: `website.save` (one section at a time), `website.publish`, `website.unpublish`, `website.media.add`, `website.media.remove`; plus `requestWebsitePhotoUpload` for the presigned PUT.
  - Photos: a presigned upload of the original (`website_upload`, ≤ 15 MB), then `sharp` makes 2400px and 1200px WebP copies (`website_image`) with EXIF stripped, and the original is deleted (`deleteObject` added to `src/server/storage.ts`). `sharp` is now a direct dependency. A photo in use by the draft or the published copy can't be removed.
  - The preview is `/site-preview/[propertySlug]` (`?view=published` for the live copy), outside the dashboard chrome, `noindex`, and its photos are served privately after the permission check. Public serving, the global site slug (property slugs are unique only per org) and SEO tags come in 10.2.
  - The main action is "Call to book" (else email, else "See the rooms") until booking arrives in 10.3.
  - Display fonts (Martel, Mukta, Rozha One; OFL) are self-hosted in `public/fonts/site` with Devanagari subsets. Template tokens are in `global.css` under `[data-site-template]` (DESIGN.md "Hotel Site Templates").

### Unit 10.2 — Host routing, public availability and SEO
- **Depends on:** 10.1, 1.5 (quote) · **Covers:** FR-22.2
- **Build:**
  - `src/proxy.ts` rewrites `{slug}.stayflo.com` to the public site route; unknown hosts 404.
  - A public availability search through `withAnonymous` and the 1.5 quote service, limited to plans marked bookable online. Rate-limited per IP (Redis).
  - SEO: per-site metadata, sitemap, schema.org `Hotel` and `Offer`, and OpenGraph images.
- **Tests:** host rewrite matrix; RLS keeps the anonymous query to one property's public data; rate limit; quote parity with the staff booking page.
- **Done when:** a published site is reachable on its subdomain and shows live prices. The gate passes.
- **Built (deviations; ARCHITECTURE §7.6 "As built (Unit 10.2)", ADR-031):**
  - The site's address is a new global column, `website.slug` (UNIQUE, format CHECK, required to publish; migration `0099`), set by a new audited action `website.set_address` from a "Web address" part of the editor. Property slugs are unique only per org, so they can't be the address. Sites published in 10.1 without an address were unpublished by the migration.
  - "Bookable online" is a new flag, `rate_plan.bookable_online` (default false, onboarding's BAR included), set in the rate-plan form and audited with the plan. A derived plan can be online while its parent isn't.
  - Anonymous access is one SECURITY DEFINER function, `stayflo_resolve_site(slug)` (migration `0100`, EXECUTE for `stayflo_app` only), returning the org and property of a published site at an active property of a group that isn't deleted. Everything else runs in `withTenant` for that property, the ADR-026 pattern; no RLS policy was opened to the anonymous role.
  - Host routing is pure (`src/libs/SiteHost.ts`, `routeHost`) and off unless `SITE_DOMAIN` is set (`localhost:3000` in `.env` for development: `{address}.localhost:3000`). On app hosts, `/s/…` is a 404, so a site is only ever reached through its own host.
  - The search is its own page, `/availability` (a GET form; no client JS), not a widget inside the templates; the templates' main button points to it. Its rate limit is Redis (`src/server/rateLimit.ts`, fixed 60 s window, client address hashed with HMAC) and fails open when Redis is down. Searched pages are `noindex` and disallowed in the site's robots file.
  - OpenGraph images are the site's own hero photo (else the first gallery photo), served by a public photo route that serves only the media the published copy shows; no generated images.
  - The staff preview gained `/site-preview/[propertySlug]/availability` (no rate limit) to try the search on the draft.

### Unit 10.3 — Online booking, payment and guest emails
- **Depends on:** 10.2, 4.5–4.6, 9.3 (so web bookings update the OTAs) · **Covers:** FR-22.3
- **Build:**
  - Checkout: guest details, a hold that reserves inventory for 15 minutes (released by a job), then payment through the property's gateway for its currency (Khalti and Fonepay for NPR; Stripe from Unit 12.4 for others; "pay at hotel" when the property allows it).
  - Reservations with source `direct`, through the reservation service.
  - Transactional email via an `EmailProvider` seam (outbox topic `notification.email`): booking confirmation, modification and cancellation, in the guest's language. The provider is chosen in this unit and recorded as an ADR.
  - Guest self-service cancel through a signed link, within the plan's policy.
- **Tests:** an expired hold returns inventory; a payment callback after hold expiry refunds or re-books; email idempotency; the e2e booking with the fake payment provider.
- **Done when:** a guest can find, pay for and cancel a stay on the hotel's own site, and the OTAs see the change. The gate passes.
- **Built (deviations; ARCHITECTURE §7.6 "As built (Unit 10.3)", ADR-032):**
  - The hold is a real reservation, not a separate hold table: checkout calls `createReservation` (rooms sold, `ari.changed` emitted) and marks it with `reservation.hold_expires_at` and `contact_language` (migration `0101`). Releasing a hold is a cancellation with the fee waived; a late payment re-books it in a savepoint or, if the room has gone, is refunded. This keeps one inventory path (rule 7) and lets the OTAs see the hold at once.
  - New feature `features/booking` (checkout, hold, settle, refund, the booking's page). Guest calls are `guestAction`s acting as `guest:web` with no permissions; jobs act as the property's system actor. New entry file `features/website/server.ts` (`resolveSite`); the booking model carries its own stay schema, since the client form can't import rates.
  - Email provider: Resend behind `EmailProvider` (ADR-032), default `log`; `email_log` (migration `0101`, RLS in `0102`, SELECT/INSERT only) makes each email send once. The Unit 9.5 `notification` handler now emails general managers.
  - The signed link is HMAC under a key derived from `ENCRYPTION_KEY` (no new secret), with `_` separators: the proxy's matcher ignores paths with dots.
  - Payment returns: `payment_intent.return_url` stores the booking page; the Khalti callback confirms the booking synchronously and redirects there; `payment.settled` covers Fonepay and polled intents. Stripe stays with Unit 12.4.
  - Test gateway: provider `fake` (enum value, migration `0101`) behind `PAYMENTS_FAKE=1`, with a page at `/api/payments/fake/<ref>`; the e2e server sets it with `SITE_DOMAIN=localhost:3008` and a throwaway `ENCRYPTION_KEY`.
  - Pay at the hotel is a new website setting, `website.pay_at_hotel`, set by the audited `website.set_booking` from a new "Online booking" part of the editor.
  - Not built: an "awaiting payment" badge on the staff reservation page (held bookings show as confirmed with guarantee `none` until paid); bounce tracking; Nepali staff alerts.

### Unit 10.4 — Custom domains and SSL
- **Depends on:** 10.2 · **Covers:** FR-22.4
- **Build:** add and verify a custom domain (DNS instructions, a verification job), SSL through the hosting provider's domains API, canonical redirects from the subdomain, and removal.
- **Tests:** verification state machine with a mocked provider API; host routing for verified domains only.
- **Done when:** a hotel serves its site on its own domain with HTTPS. The gate passes.
- **Built** (ARCHITECTURE §7.6 "As built (Unit 10.4)", ADR-033):
  - `website_domain` (migration `0103`; RLS, the domain resolver and the claims function in `0104`, which also widens `stayflo_resolve_site` to return the address and domain).
  - Ownership is our own TXT record, checked before the provider is called; pending claims may overlap, one per name goes active.
  - Checks are delayed outbox jobs (`website_domain.check`, a sequence per chain, a 72-hour window); removal queues `website_domain.release`.
  - Vercel's domains API behind `HostingProvider`; `DOMAIN_HOSTING=fake` in development (first labels `no-txt`, `no-dns`, `taken`, `refused` fail on purpose).
  - Host routing: other well-formed hosts are a `domain` route; the subdomain answers 308 to an active domain; every generated link uses it.
  - Not built: alerts when a domain connects or fails, a `www` and root pair, rechecking active domains.

## Phase P11 — Compliance and finance depth

### Unit 11.1 — IRD CBMS real-time invoice sync (Nepal)
- **Depends on:** 4.8, 8.1 · **Covers:** PRD §6 "IRD CBMS"; new FR-23.1
- **Build:**
  - Outbox topics `invoice.issued` and `credit_note.issued` for NP properties only. A handler posts each document to CBMS, with retries and an idempotent `cbms_sync` row (status, response, attempts).
  - The CBMS credentials per property in `property_secret`. A sync status on each invoice, and a "not synced" report.
  - The IRD certification report pack (sales register, materialized view report, audit trail export) as `report.export` formats.
- **Tests:** payload mapping against IRD's spec; retry and idempotency; IN and OTHER properties never sync.
- **Done when:** every Nepal invoice and credit note reaches CBMS or is listed as pending with its reason, and the certification pack exports. The gate passes.
- **Built** (ARCHITECTURE §7.7, ADR-034):
  - `cbms_sync` (migration `0105`, RLS `0106`): one row per Nepal document, created when it's issued; `invoice.issued` and `credit_note.issued` start its first chain, delayed `cbms.sync` jobs retry (ten attempts over about 28 hours), and staff start new chains.
  - The IRD format (fields, BS dates, fiscal year, amounts, reply codes) is one adapter, `invoicing/cbms`, built to community documentation of CBMS because IRD's document wasn't available: **check it against IRD's document or test account before go-live.** `CBMS_FAKE=1` fakes IRD in development.
  - The login is `property_secret` `cbms.credentials`; Settings → IRD (CBMS) saves it and lists and re-sends what isn't in CBMS (`cbms.login.save`, `cbms.retry`). Invoices show their CBMS state.
  - The certification pack: Nepal-only reports `sales_register`, `materialized_view`, `audit_trail` and `cbms_unsynced` (report names added in `0105`). The reports page now shows at most 500 rows (exports have all).
  - Not built: sending documents issued before this unit, splitting exempt charges on a VAT invoice, alerts on failures.

### Unit 11.2 — India GST compliance: e-invoicing and returns
- **Depends on:** 8.1, 4.8 · **Covers:** new FR-23.2 (out of scope in 8.1)
- **Build:** IRN generation through an IRP or GSP partner for B2B invoices above the threshold, the signed QR code on the invoice, cancellation within the allowed window, and a GSTR-1 export (B2B, B2C and HSN/SAC summary). Confirm the rules with an Indian CA first.
- **Tests:** payload mapping, IRN stored on the snapshot, B2C invoices skipped, GSTR-1 totals match the journal.
- **Done when:** an Indian property can issue e-invoices and file GSTR-1 from StayFlo's export. The gate passes.

### Unit 11.3 — City ledger (accounts receivable)
- **Depends on:** 4.3 (routing and transfers), 4.7 (journal) · **Covers:** PRD §6 "City ledger / AR"; new FR-23.3
- **Build:**
  - Company accounts (name, tax ID in the market's format, credit limit, payment terms), reusing house accounts where they fit.
  - Transfer from a guest folio to the city ledger at check-out, posted to `city_ledger` in the journal.
  - Statements (PDF and email), payments against open items, aging buckets (0–30, 31–60, 61–90, 90+), and write-off with permission.
  - OTA prepaid stays from 9.4 settle here: the OTA is a company account.
- **Tests:** journal balance on transfer, payment and write-off; aging at a date; credit limit enforcement.
- **Done when:** accounts can bill companies and OTAs, collect and age what they owe. The gate passes.
- **Built** (ARCHITECTURE §7.8, ADR-035):
  - `company_account`, `ar_item`, `ar_payment`, `ar_allocation`, `ar_write_off` and `folio.company_account_id` (migration `0107`, RLS, append-only and business-date triggers in `0108`). Posting kind `transfer` (source `city_ledger`) moves a window's balance; night audit journals it Dr city ledger, Cr guest ledger. Payments and write-offs are journaled when recorded.
  - Check-out bills linked windows first; reservation and house account pages bill a window or move its balance now. Finance → City ledger lists accounts with aging; each account has payments, write-offs, a print statement and an emailed PDF statement (`city_ledger.statement`). Report `ar_aging`. Prepaid OTA bookings (9.4) now bill an OTA account found or made by name.
  - New permissions `city_ledger.read/transfer/manage/payment/write_off` (PRD §3). New template accounts 5200 Bad debts and 5300 Commissions (21 accounts).
  - **Deviations:** accounts are per property, not shared by a group; "reusing house accounts" became a link from any window (house account or stay) to an account; aging counts from the billing date, not the due date; a payment can't exceed what is owed (no credit on account).
  - Not built: reversing a transfer, payment or write-off; a credit note after a transfer reducing the item; 5200/5300 on existing properties (any expense account can be picked); statements emailed in Nepali.

### Unit 11.4 — Multi-currency group consolidation
- **Depends on:** 8.1, 4.7 · **Covers:** PRD §6 "Multi-currency group consolidation"; new FR-23.4
- **Build:** a group reporting currency, an FX rate table (manual entry and an optional rates feed), consolidated reports (revenue, occupancy, trial balance) converted at the period's rate, and FX revaluation entries for open foreign-currency balances.
- **Tests:** conversion rounding in minor units; consolidation of an NPR and an INR property; revaluation entries balance.
- **Done when:** a group with properties in two currencies sees one set of numbers. The gate passes.
- **Built (Unit 11.4):**
  - `consolidation` feature: `group_setting`, `fx_rate` (migrations `0109`, `0110` RLS); exact rational rate maths with direct, inverse and cross rates; `consolidate()` for revenue, occupancy and the trial balance with a translation difference; the NRB feed (`fx.nrb_fetch`, nightly `fx.nrb_all`); actions `group.settings.save`, `fx.rate.save`, `fx.rate.delete`, `fx.nrb.fetch`; pages Group reports and Exchange rates. Permissions `group.reports.read`, `group.fx.manage` (org admin only).
  - **Deviations (ADR-036):** no revaluation entries (no property holds foreign-currency balances); equity at the closing rate (no historical rates); P&L lines at monthly averages; NRB mid rate; a property without a rate is left out and named; org admin only.
  - Not built: exports of group reports; eliminations between properties; feeds other than NRB.

## Phase P12 — Commercial tools

### Unit 12.1 — Group blocks and deposit schedules
- **Depends on:** 2.3, 4.4 · **Covers:** PRD §6 "Group blocks / allotments"; new FR-24.1
- **Build:** a group block holding rooms per type and night (taking inventory like reservations), a pick-up list of named reservations, a release date that returns unpicked rooms (job), and deposit schedules with due dates and reminders. ARI from 9.3 reflects blocks.
- **Tests:** inventory taken and released; pick-up never exceeds the block; the release job is idempotent.
- **Done when:** sales can hold rooms for a wedding or tour group and fill them over time. The gate passes.
- **Built (Unit 12.1):**
  - Reservations feature: `group_block`, `group_block_room`, `group_block_night (held, picked)`, `group_block_deposit`, `reservation.group_block_id` (migrations `0112`, `0113` RLS and the folio FK); `email_log.kind` gains `deposit_reminder`. Services `service/groups.ts` (create, update, release, deposits, pick-up), `service/inventory.ts` (hotel and block inventory moves shared by every booking path), `deposits.ts` (pure waterfall), `service/reminders.ts`. Actions `group_block.create`, `group_block.update`, `group_block.release`, `group_block.save_deposits`, `reservation.pick_up`. Jobs `group_block.sweep` (hourly, platform), `group_block.release`, `group_block.remind` (notifications sends the email). Pages Groups and a group's page; a group reservation links to its group. Permissions `group_block.read`, `group_block.manage`.
  - **Deviations (ADR-037):** held rooms count as sold (no new availability rule); blocks never use the overbooking allowance; a group stay keeps the block's plan and price; deposits are a schedule against payments on the group's house account, not a ledger of their own.
  - Not built: per-guest billing splits for the group (use folio windows), a rooming-list import, cut-off by room type, a rooming list for the contact to fill in.

### Unit 12.2 — Corporate and travel agent portal (B2B)
- **Depends on:** 11.3, 12.1 · **Covers:** PRD §6 "B2B portal"; new FR-24.2
- **Build:** agent and corporate users (Clerk, a separate role kind), negotiated rate plans visible only to their account, booking through the portal, commissions per booking, and statements through the city ledger.
- **Tests:** rate visibility isolation; commission arithmetic; the portal never sees other accounts' bookings (RLS).
- **Done when:** a partner agency can book its negotiated rates itself. The gate passes.
- **Built (Unit 12.2):**
  - Partners feature: `partner_member`, `rate_plan_account`; `rate_plan.is_private`; `company_account.kind` gains `agency` with `commission_bps`; `ar_item.commission_minor`, `ar_write_off.commission`; `reservation.source` gains `portal` and `reservation.company_account_id` (migrations `0114`, `0115` RLS, `partner_scope` policies and the SECURITY DEFINER lookups); `audit_log.actor_type` gains `partner`, `email_log.kind` `partner_invite`. Kernel `partnerAction()`, `requirePartner()`, `partnerPortals()` (`src/server/partner-action.ts`, `partnerAccess.ts`). Services `service/access.ts` (invite, revoke, plans), `service/portal.ts` (book, cancel, credit exposure); city ledger `commission.ts` and the commission at transfer and net payment with its write-off. Staff actions `partner.invite`, `partner.revoke`, `partner.rate_plans`; partner actions `partner.book`, `partner.cancel`. Job `partner.invited` (the invitation email). Pages `/portal`, `/portal/[memberId]`; a Partner portal section on a company account's page; agency kind and commission on the account form; Negotiated rate on the plan form.
  - **Deviations (ADR-038):** partners are Clerk users outside the organization, not a role kind inside it; the tenant comes from a SECURITY DEFINER membership lookup and the URL's membership id, and restrictive RLS policies scope every partner transaction to its account. Agencies are billed gross with the commission credited, then written off to `5300` Commissions when the net is paid.
  - Not built: allotments for an account (use a group block), commission on charges other than rooms, a partner's own users management, per-account rate overrides inside a shared plan, statements by email from the portal (staff send them).

### Unit 12.3 — Dynamic pricing rules
- **Depends on:** 1.4 (rate grid), 9.3 · **Covers:** PRD §6 "Dynamic pricing rules"; new FR-24.3
- **Build:** rules by occupancy and lead time (for example, +10% above 80% occupancy), evaluated by a job that writes the rate grid through the rates service (so 9.3 pushes the result), with a floor and ceiling per plan, a preview before activation, and an audit of every automatic change.
- **Tests:** rule evaluation; floor and ceiling; a manual price lock wins over rules; the job is idempotent.
- **Done when:** a revenue manager can set rules once and see prices follow demand on every channel. The gate passes.
- **Built (Unit 12.3):**
  - `pricing_rule`; `rate_plan.pricing_floor_bps`/`pricing_ceiling_bps`; `rate_price.base_amount_minor`, `rule_bps`, `locked` (migrations `0116`, `0117` RLS). Pure `pricing.ts` (occupancy, matching, sum and clamp); `service/pricing.ts` (evaluate, optimistic write, `rate_price.auto` audit and `ari.changed`, rules, limits, lock, preview); `setPrices` now edits the base and reprices. Actions `pricing_rule.save`, `pricing_rule.set_active`, `pricing_rule.delete`, `rate_plan.pricing_limits`, `rate_price.lock`; read `previewPricingRule`. Jobs `pricing.sweep` (hourly at :25 UTC) and `pricing.evaluate`. Page `/rates/rules`; the rate grid's rule and lock marks and its Lock/Unlock modes.
  - **Deviations (ADR-039):** floor and ceiling are percentage limits on the summed adjustment, not absolute prices; the grid keeps the staff price as a base rather than the job overwriting it; rules also reprice inline after every change, not only from the job.
  - Not built: forecast-driven pricing, rules by weekday or season, absolute price limits, pricing derived plans by their own rules.

### Unit 12.4 — Stripe and Indian payment gateways; StayFlo billing outside Nepal
- **Depends on:** 7.1 (BillingProvider seam), 4.5, 8.1 · **Covers:** PRD §6 "Stripe Billing adapter"; new FR-24.4
- **Build:**
  - A Stripe `PaymentProvider` for guest payments in non-NPR currencies, and Razorpay for INR. Both declare their currencies, so 8.1's gateway filter offers them.
  - A Stripe `BillingProvider` for StayFlo subscriptions billed in INR or USD by a non-Nepal entity, with plan prices per currency.
- **Tests:** adapter tests with mocked HTTP; webhook idempotency; currency filtering in Settings → Payments; billing in two currencies.
- **Done when:** an Indian or international property can take online payments, and StayFlo can bill groups outside Nepal. The gate passes.
- **Built (Unit 12.4):**
  - Payments: `providers/stripe.ts` (Checkout Sessions), `providers/razorpay.ts` (Payment Links), `src/utils/stripe.ts` (form encoding, signatures); `minimum` per currency; `gatewaysFor` gives Razorpay and Stripe by currency; credentials and the mode check in `service/gateways.ts`; `handleGatewayWebhook`; routes `/api/webhooks/stripe` and `/api/webhooks/razorpay` (GET return through the shared `gatewayReturn.ts`, now Khalti's too; POST signed webhook per property). Enums gain `stripe`, `razorpay` (migration `0118`), posting to `wallet_clearing`. Settings → Payments lists every gateway for the currency with its webhook URL; the folio's collect and refund sheets, the website checkout, the city ledger statement, reports and night audit name them.
  - Billing: `plan_price` (INR and USD placeholders, migration `0119`); `subscription.provider_customer`, `currency`; `src/libs/BillingEnv.ts`; `service/stripeBilling.ts` (billing currency by market, Checkout, portal, webhook read, sync); actions `billing.checkout`, `billing.portal`; route `/api/webhooks/stripe-billing`; the billing page's plan picker, Manage billing and the back-from-Checkout notice.
  - **Deviations (ADR-040):** the billing webhook runs in `withSystem()` (rule 1 exception, allowed in ESLint for that file); a superadmin's change to a Stripe-billed group is overwritten by the next Stripe event.
  - Not built: self-serve plan changes for a Stripe-billed group (support changes it), tax on StayFlo's invoices abroad (GST, VAT), Razorpay for StayFlo's own billing, partial captures, Stripe's own payout reconciliation.

## Phase P13 — Reporting at scale

### Unit 13.1 — Read replica, MIS dashboards and forecasting
- **Depends on:** 4.11, 11.4 · **Covers:** PRD §6 "Read replica"; new FR-25.1
- **Build:** route report queries to a read replica (a `withTenantRead()` that keeps RLS), MIS dashboards (occupancy, ADR, RevPAR, pick-up and pace, channel mix), and a simple forecast of occupancy from bookings on the books and last year's pace.
- **Tests:** RLS on the replica path; dashboard figures from seeded data; the forecast against a known series.
- **Done when:** owners see trends without slowing the front desk. The gate passes.

## Phase P14 — Guest services and events

Planned 2026-12-30 with the product owner. Decisions behind it: parking is free and first come, so there are no spots, only vehicles on the stay; events are run by the front desk on one screen for every type; venues are whole spaces; tentative overlaps warn and confirmed overlaps are refused; people are billed at the higher of guaranteed and actual; catering uses the menu module with its own categories; the kitchen switches between room service and catering. Architecture: §6.3 "Events", §7.14, ADR-042.

### Unit 14.1 — Vehicle details on the reservation
- **Depends on:** 2.3, 2.7 (registration card) · **Covers:** PRD §6 "Vehicle details"; new FR-26.1
- **Build:** `reservation_vehicle` (plate as typed and a normalized plate, type, note; ≤ 5 per stay, unique normalized plate per stay) with RLS; a reservations service to add, change and remove vehicles (audited); a Vehicle details section on the booking form, the check-in form and the reservation page; plate search in the front desk search (normalized, 3+ characters); a "with vehicles" filter on the in-house list and a printable vehicles-in-house sheet; plates on the registration card; the guest's last vehicle offered on a new booking. Actions `reservation.vehicle.save`, `reservation.vehicle.remove` (`reservation.modify`), with `gen:actions` and AdminActionDocs.
- **Tests:** normalization (`BA 2 PA 1234`, `ba-2-pa-1234` match); the per-stay limit and duplicate refusal; the in-house filter drops checked-out stays; plate search finds a partial plate; RLS isolation for the new table; the section and sheet render in en and ne.
- **Done when:** the desk can answer "whose car is this?" from a plate in one search. The gate passes, and `/impeccable audit` and `/impeccable polish` have run on the changed screens.
- **Built (Unit 14.1):**
  - `reservation_vehicle` and enum `vehicle_kind` (migrations `0121`, `0122` RLS); shared rules in `src/utils/vehicles.ts` (`plateKey`, `plateMatches`, `VehicleList`: ≤ 5, each plate once, empty note as none), used by both features' inputs. Service `reservations/service/vehicles.ts`: `writeVehicles` (replace the list under the reservation row lock: kept plates updated in place, new added, missing removed; audit `reservation.vehicles_saved` with before and after; CONFLICT once the stay is checked out, cancelled or a no-show) and `vehiclesOf`. Booking (`CreateReservationInput.vehicles`), check-in and walk-in (`RegistrationFields.vehicles`) write through it in their own transaction.
  - Action `reservation.vehicles.save` (`reservation.modify`); read `lookupGuestVehicles` (`reservation.create`). UI: `src/components/VehicleFields.tsx` (+ `vehicleDrafts.ts`) on the booking form (offering the guest's last vehicles), the check-in and walk-in sheet, and `VehiclesPanel` on the reservation page; the front desk board's plates on each row, a plate search over the board's stays, the in-house "With vehicles" filter and a link to `/dashboard/[slug]/vehicles` (`VehiclesSheet`, printable); plates on the registration card.
  - **Deviations:** one save action replacing the list instead of separate save and remove actions; the plate search is on the front desk board over the day's stays (there is no app-wide front desk search to hook into); a `sort` column keeps the order staff entered; Devanagari digits match ASCII ones. The `event.*` permissions of Unit 14.2 are granted in `rbac.ts` already, so the matrix keeps matching PRD §3.
  - Not built: a plate search across past stays, vehicles from OTA or website bookings (they never carry one), parking spots.

### Unit 14.2 — Venues, event bookings and the venue calendar
- **Depends on:** 0.6 (properties), 11.3 (company accounts), 12.1 · **Covers:** PRD §6 "Halls & events"; new FR-27.1
- **Build:**
  - New `events` feature: `venue`, `event` (number from `event_sequence`), `event_day`, `event_session` with RLS. A gist `EXCLUDE (venue_id WITH =, during WITH &&) WHERE (blocks_venue)` on sessions; `blocks_venue` is set by the service for confirmed and completed events only.
  - Services for venues (`inventory.manage`) and events (`event.manage`): create, update with an optimistic `version`, set status (tentative with an option date, confirm, cancel or lose with a reason), days and sessions with slot presets and the venue's default price. Overlap check that returns warnings for open events, and maps the exclusion violation to a CONFLICT naming the clashing event. Capacity warning per layout.
  - The one event screen with type-driven default sections (organiser, contact, days and sessions, headcounts, notes; the sections Units 14.3–14.4 fill appear as they land).
  - Operations → Events: venue calendar (day and week), list with status and type filters and the option-expired mark; Settings → Venues.
  - Permissions `event.read`, `event.manage`, `event.discount` in `rbac.ts` (PRD §3). Actions with `gen:actions` and AdminActionDocs.
- **Tests:** the exclusion constraint refuses overlapping confirmed sessions (PGlite integration and a `pg` concurrency test with two confirms at once); a tentative overlap saves with a warning; a session crossing midnight; capacity warning; status transitions and their refusals; the option-expired mark against the business date; RLS isolation for every new table; calendar and form UI tests.
- **Done when:** the front desk can enquire, hold and confirm a hall for a multi-day event and see it on the calendar, and two confirmed events can never share a hall. The gate passes, plus the design workflow.
- **Built (Unit 14.2):**
  - Feature `src/features/events` (schema, model, `service/venues.ts`, `service/events.ts`, queries, actions, components). Tables `venue`, `event_sequence`, `event`, `event_day`, `event_session` (migration `0123`); RLS, a restrictive `partner_scope` and grants, the `event_session_no_overlap` gist exclusion and the `(property_id, during)` gist index (`0124`). `translatePgError` maps the exclusion to CONFLICT `venueId: taken`.
  - Actions `venue.create`, `venue.update`, `venue.set_active` (`inventory.manage`); `event.create`, `event.update`, `event.set_status` (`event.manage`). Saves return `warnings` (clash with another event still on; guaranteed above the layout's seats). Status moves: tentative (option date, also to extend) from enquiry or tentative; confirmed from enquiry or tentative; back to enquiry from tentative; cancelled or lost with a reason from any open status.
  - Screens: Operations → Events (`/dashboard/[slug]/events`, calendar by day or week, and the list by period, status or option expired, and type), `/events/new`, `/events/[eventId]` (status bar, warnings, the one form; read-only once over or without `event.manage`), Settings → Venues (`/settings/venues`). `src/utils/BusinessDate.ts` gains `timeInTimeZone`.
  - **Deviations:** the event's account, discounts, cancellation terms, `sections` and the group link are left to Units 14.3–14.4 (their columns aren't created yet); type-driven sections have nothing to open until those land. "Completed" is reached only by closing (14.3). The `event.*` permissions were granted in Unit 14.1. A confirm's clash is checked by the service first, to name the other event; the exclusion constraint is the backstop for confirms that race (`events.pg.test.ts`).

### Unit 14.3 — Catering menu, event charges, discounts, closing and cancellation
- **Depends on:** 14.2, 5.2 (menu), 4.2 (posting service), 4.8 (invoicing), 11.3 · **Covers:** new FR-27.2, FR-27.3
- **Build:**
  - Menu: `menu_category.kind room_service|catering` (default room service). The guest QR menu and room-service ordering read room service only; event meals take catering items only.
  - `event_meal` (item and price snapshots, serving time, planned and served plates), `event_line` (package, extra, other: quantity, price, days covered, charge code, discount), discounts on lines and on the event.
  - Property settings: front desk discount limit (bps), default free-cancellation days, default cancellation fee. Accounting template gains revenue account 4400 Banquet & events and charge codes for hall hire, event packages and cancellation fees, with a backfill migration for existing properties.
  - Pure `eventBilling.ts`: billed people per day and per meal at max(guaranteed, actual), line totals, discounts, the limit check, and the estimate with taxes through the tax engine.
  - Each event's own house-account folio, created with the event: advances through `payment.collect`, refunds as usual.
  - Close: confirm actuals, post every charge once (`folio_posting_source_unique` with source `event`, `source_ref event:<id>:<line>`), complete and lock.
  - Cancel: fee after the free-cancellation date, waived with `event.discount`. Then invoice, settle or bill to the city ledger through the existing flows.
  - The estimate, billing and cancellation sections on the event screen.
- **Tests:** the billing maths as pure unit tests (higher of guaranteed and actual, per day and per meal, discounts, rounding in minor units, tax through the engine); the discount limit refuses and permits by permission; closing twice concurrently posts once (`pg`); the cancellation fee before and after the date, with an advance applied; a catering item is missing from the QR menu and a room-service item is refused for a meal; the invoice lists the event's charges; the city-ledger transfer of the event account.
- **Done when:** an NGO training can be quoted, take an advance, close on its real headcount and be invoiced or billed on credit, and a late cancellation charges its fee. The gate passes, plus the design workflow.
- **Built (Unit 14.3):**
  - Migrations `0125` (generated: `event` columns for the account, discount, cancellation terms and closing; `event_meal`, `event_line`, `event_setting`; `menu_category.kind`; `posting_source` `event` and the `folio_posting_event_unique` index; the four event charge system keys) and `0126` (RLS, `tenant_isolation`, restrictive `partner_scope` and grants for the three new tables; backfill of account 4400 and the HALL, EVENT_PKG, EVENT_EXTRA and EVENT_CXL charge codes with their tax rules for existing properties).
  - Pure `src/features/events/eventBilling.ts` (billed people and plates, discounts, the limit check, the cancellation fee, the posting plan) with unit tests; `service/billing.ts` (the estimate through the tax engine, the account, closing, the cancellation fee) and `service/settings.ts` (event terms). Folio gains `postEventCharges` and `setHouseAccountPayee`.
  - Actions `event.close` (`event.manage`) and `event.settings.update` (`property.settings.manage`); `event.create`, `event.update` and `event.set_status` take meals, lines, discounts, terms and a fee waiver.
  - Screens: the event form gains each day's meals, Packages and extras, and Discount and cancellation with a live subtotal before tax; the event page gains the estimate and the event account (with a link to the house account, for `folio.read`), Close event (on or after the last day) and the fee and waiver in the cancel sheet; Settings → Venues gains Event terms; the menu's category sheet gains "Served as" (room service or catering).
  - **Deviations:**
    - Event terms are an `event_setting` row per property (defaults 10 %, 7 days, 25 %), not property settings columns.
    - There are no `posting_id` columns on meals and lines: each item posts once under its own `source_ref` (`event:<id>:session|meal|line:<row>`), guarded by a partial unique index on `source_ref like 'event:%'` (a new enum value can't be used in its own migration). A discount posts as a negative line on the same charge code (`…:discount`), so service charge and VAT follow it and the estimate matches the posting exactly.
    - A package covers `dates date[]`, not `day_ids`, so a day kept by date keeps its package; `per_person` is implied by the kind.
    - An extra charge code, EVENT_EXTRA, so extras don't post as packages.
    - Discounts are on lines and on the whole event; meal and hire prices are edited directly. The limit check runs only when the discounts change, so an unchanged manager's discount survives a front desk save.
    - A completed event is fixed by the service (no edit, status move or second close), not a trigger.
    - `sections` is not stored: the type opens Packages and extras by default in the form, and a line keeps it open.
    - `cancelFee` null on create means the property default; `freeCancelUntil` null means the default number of days before the first day, shown as a hint.
    - The kitchen columns of `event_meal` (status, timings, served by) are left to Unit 14.4.
    - The organiser PAN is checked by `checkTaxId` with the property's country, as company accounts.

### Unit 14.4 — Kitchen catering side, event paperwork, guest list and groups
- **Depends on:** 14.3, 5.6 (kitchen screen), 12.1 · **Covers:** new FR-27.4
- **Build:**
  - Kitchen screen Room service / Catering switch, remembered per device, with the other side's count. A catering list of today's confirmed events' meals by serving time, with the event label. Meal status pending → preparing → ready → served with plates served (`kot.read` to see, `kot.prepare` to move; no posting).
  - Printable event order sheet and daily attendance sheet, as `.paper` documents in en and ne.
  - `event_attendee` with typed entry and a CSV or Excel upload (parsed in the action, ≤ 1,000 rows).
  - `event.group_block_id`: link an existing block or start one prefilled, each page linking the other.
  - Events report (by type and status: events, headcount, revenue) on the reports page with CSV export.
- **Tests:** the catering list shows only today's confirmed meals; status moves and their permissions; served plates reach the close; the upload's validation and row limit; the link both ways; the report figures from seeded events; kitchen switch UI test; RLS for `event_attendee`.
- **Done when:** the kitchen cooks event meals from its own side of the screen, the banquet team works from the printed sheet, and the organiser gets an attendance sheet. The gate passes, plus the design workflow.
- **Built (Unit 14.4):**
  - Migrations `0127` (generated: `event_meal_status` and the meal's kitchen columns, `event.group_block_id` with its FK and unique index, `event_attendee`), `0128` (RLS, `tenant_isolation`, restrictive `partner_scope` and grants for `event_attendee`) and `0129` (`report_name` gains `events`, for exports).
  - Services `service/kitchen.ts` (`moveMeal`), `service/attendees.ts` (`saveAttendees`, `importAttendees` through the imports parser, now exported from `@/features/imports`) and `service/groups.ts` (`linkGroup`). Queries `getCateringBoard`, `getLinkableGroups`, `getEventOfGroup`, `getGroupPrefill`; `getEvent` gains the guest list, the linked block and each meal's status. The reports gain `events`.
  - Actions `event.meal.move` (`kot.prepare`), `event.attendees.save`, `event.attendees.import`, `event.link_group` (`event.manage`).
  - Screens: the kitchen page's Room service / Catering switch (`KitchenSides`, stored per device) and `CateringBoard`; on the event page the guest list (typed in a side sheet or uploaded), Overnight guests (link, unlink, start a block), and the two print links; `/events/[eventId]/order-sheet` and `/events/[eventId]/attendance`; the groups page's `?event=` start; the group block page names its event; Reports → Events. `PrintButton` moved to `src/components`.
  - **Deviations:**
    - The catering board and the switch live in the restaurant feature, typed by their own props; the kitchen page passes them the events feature's reads, so restaurant doesn't depend on events.
    - "Today" is the business date. Served meals leave the lanes and are counted in a line above them.
    - A kitchen move doesn't change the event's version, so an open event form still saves. A save keeps each meal that stays (same day and item, in serving order) with its id and its kitchen progress; before, every save replaced the meals' rows.
    - The guest list file goes to the action as base64 (at most 512 KB, under the 1 MB server action limit), not through storage. A file whose headings don't name a name column has no header row and is read as name, organisation, phone, email; a one-line file reads as headings only and is refused as empty.
    - A block started from an event is linked by a second call after it is created (`event.link_group`), not in the block's transaction; if that fails, the event page still offers the link. Linking doesn't change the event's version.
    - The events report counts events by their first day; revenue is the charge postings from closing and cancelling and their reversals, before tax; rows follow the order of the type and status enums.
    - The RLS isolation test now also covers `event_meal`, `event_line` and `event_setting` (left out in Unit 14.3).
- **Follow-up (venue setup, after Unit 14.4):** Settings → Venues redesigned on the house's aligned settings rows (`src/components/form/SettingRows.tsx`, also used by the event terms). A new venue asks its kind first (`venue.category`); the kind orders the layouts asked and suggests equipment (`CATEGORY_SETUP` in `model.ts`), kept in `venue_equipment` with items typed in. A fault on a venue or one of its items is a maintenance ticket (`maintenance_ticket.venue_id`, `venue_equipment_id`), reported from the venue's Faults sheet with `maintenance.create` and shown on the Maintenance desk. Migrations `0130` (generated) and `0131` (RLS, grants, the item FK that clears only its own column).
- **Follow-up (event price breakdown and quotation, after Unit 14.4):** the event form ends with a live line-by-line breakdown with service charge, VAT and the total (`EventBreakdown.tsx`). It uses the same arithmetic as the saved estimate: the pure tax engine moved to `src/utils/tax.ts` so client code can use it, `taxesOf()` in `eventBilling.ts` is shared with `estimateOf()`, and `getEventFormOptions` carries the hall code and each charge code's taxes. `/events/[id]/quotation` (`EventQuotation`, `getEventQuotation`) prints the saved estimate for the organiser. It is not a tax invoice.

## Phase P15 — Money out: vendors, expenses, cash and stores

Planned 2027-01-01 with the product owner, after client pitches showed StayFlo tracked only the money coming in. Decisions behind it: payables mirror the city ledger (an append-only sub-ledger per property, journaled when recorded); TDS is withheld on vendor payments at rates kept as data for the accountant to confirm; one cash drawer per property, counted once a business date; salaries are a plain expense (payroll stays in Phase 3); stock is valued at moving average cost and moves only by explicit movements; recipes cost dishes and compare expected with actual use, and never deduct stock on a sale; bar and minibar stock wait for the full POS (Phase 3). ADR-043.

### Unit 15.1 — Vendors, purchase bills and accounts payable
- **Depends on:** 4.7 (journal), 11.3 (the city ledger, as the pattern) · **Covers:** new FR-28.1
- **Build:**
  - New feature `payables`: `vendor`, `purchase_bill` (property-sequential number, vendor bill number unique per vendor, bill date, business date, due date, input VAT, total, attachment, journal entry), `purchase_bill_line` (expense account, description, quantity in thousandths, unit price, amount), `vendor_payment`, `ap_allocation`, `vendor_credit` (credit notes), `bill_cancellation`, `tds_type`. RLS, grants and append-only triggers in a custom migration, as the city ledger.
  - Accounting template: Input VAT (1200, system key `input_tax`; GST input credit in India), Inventory (1300, for 15.4), TDS payable (2300), Cash over and short (5110), and expense accounts for hotels (food and beverage cost, guest and housekeeping supplies, utilities, fuel and gas, repairs and maintenance, salaries and wages, rent, marketing, office and administration, other), with a backfill for existing properties. Nepal TDS types seeded as data, marked for the accountant to confirm.
  - Service: record a bill (VAT suggested from the property's rate, checked to 1 unit per line), pay oldest first with optional TDS, credit notes, cancel an unpaid bill; every one journaled on the business date through `postJournalEntry`.
  - Permissions `payables.read`, `payables.manage`, `payables.pay` (PRD §3); actions, `npm run gen:actions` and `AdminActionDocs` (en, ne).
  - Screens: Finance → Vendors (what each is owed, by age), a vendor page (bills, payments, credits, print statement), a bill sheet, a payment sheet. Reports `ap_aging` and `purchases`.
- **Tests:** journals balance for bill, payment with TDS, credit note and cancellation; oldest-first allocation and the overpayment refusal; ageing on a date; VAT tolerance; a bill number twice for one vendor refused; append-only triggers; RLS isolation for every new table; concurrent payments never overpay (`pg`); the screens in en and ne.
- **Done when:** the accountant can enter a vendor's bill, pay it with TDS and see what the hotel owes by age. The gate passes, plus the design workflow.
- **Built (Unit 15.1):**
  - Migrations `0132` (generated: the payables tables, `tds_type`, `journal_source` `payables`, `report_name` `ap_aging` and `purchases`) and `0133` (RLS, `tenant_isolation`, restrictive `partner_scope` and grants for the eight tables; append-only and business-date triggers; backfill of 1200, 1300, 2200, 2300, 5110 and 5400–5990 and the Nepal TDS types for existing properties, idempotent).
  - Pure `src/features/payables/bills.ts` (line amounts, VAT suggestion and tolerance, TDS, the journal lines) with unit tests; `service/vendors.ts`, `service/ledger.ts` (bills, payments, credit notes, cancelling, ageing, purchases), `service/accounts.ts`. `src/utils/aging.ts` moved out of the city ledger, shared by both ledgers. `postJournalEntry` takes source `payables` and `reverses_entry_id`.
  - Actions `payables.vendor.save`, `payables.bill.record`, `payables.bill.cancel`, `payables.credit.record` (`payables.manage`) and `payables.payment.record` (`payables.pay`).
  - Screens: Finance → Vendors, the vendor page with its sheets, the printable statement; reports AP aging and Purchases.
  - **Deviations:**
    - Input VAT and Accounts payable are found by code (1200, 2200), not by new system keys: `drizzle-kit migrate` runs pending migrations in one transaction, and Postgres refuses a new enum value in the transaction that added it, which the backfill would need (ADR-043 updated).
    - No property-sequential bill number: the vendor's own number (unique per vendor) identifies a bill, and the journal entry has its own number.
    - No bill attachment yet: photos of bills and receipts come with the upload work of 15.2.
    - The statement is a print view only; emailing it to a vendor is left out (vendors don't need it as companies do).

### Unit 15.2 — Quick expenses and approvals
- **Depends on:** 15.1 · **Covers:** new FR-28.2
- **Build:**
  - `expense_category` (name, Nepali name, expense account, active; seeded by market, backfilled) and `expense` (category, amount, input VAT, method, payee or vendor, note, receipt photo, status recorded | awaiting approval | rejected, business date, journal entry, reversal). Property setting: the approval limit.
  - Service: record (journaled at once up to the limit, otherwise waiting), approve, reject with a reason, reverse with a reason. Purchase bill lines (15.1) also take an expense category.
  - Permissions `expense.record`, `expense.approve`; actions and docs.
  - Screens: Finance → Expenses (the day, waiting for approval, filters), a quick add sheet built for the desk (amount first, category chips, method, payee, receipt photo from a phone's camera), the approval sheet; Settings → Accounting gains expense categories and the limit. Report `expenses`.
- **Tests:** the limit decides recorded or waiting; nothing journaled until approved; approval and rejection permissions; reversal journal; the receipt upload's size and type; RLS; the screens in en and ne.
- **Done when:** the desk can record a taxi fare in seconds and a manager approves the big ones. The gate passes, plus the design workflow.
- **Built (Unit 15.2):**
  - Migrations `0134` (generated: `expense_category`, `payables_setting`, `expense`, `expense_decision`, `expense_reversal`, the bill's `attachment_key` and the line's `expense_category_id`, `journal_source` `expense`, `report_name` `expenses`) and `0135` (RLS, `tenant_isolation`, `partner_scope` and grants for the five tables; append-only and business-date triggers on the three expense tables; the categories backfilled for existing properties, idempotent, with no new enum value).
  - `service/expenses.ts` (record, decide, reverse, the limit, `expensesBetween`), `service/expenseCategories.ts`; categories seeded with the chart (`EXPENSE_CATEGORIES`, 12 with Nepali names), the limit's default per market (`defaultExpenseApprovalLimit`).
  - Actions `expense.record`, `expense.reverse` (`expense.record`), `expense.decide` (`expense.approve`), `expense_category.save` and `payables.settings.update` (`accounting.manage`); `requestReceiptUpload` and `openReceipt`. 218 actions in the catalogue.
  - Screens: Finance → Expenses with its sheets; Settings → Accounting's limit and categories; the bill sheet's categories and photo, the vendor page's bill photo. Report Expenses.
  - Tests: `tests/integration/expenses.int.test.ts` (12), `tests/integration/payables-rls.int.test.ts` (every 15.1 and 15.2 table, which 15.1 lacked), `expenses.test.tsx` (10, en and ne), the receipt kind in `storage.test.ts`, `vatIncluded` in `bills.test.ts`.
  - **Deviations:**
    - No `status` column: approval, rejection and reversal are rows of their own (`expense_decision`, `expense_reversal`), so the append-only expense is never updated, and the status is derived. An approved expense shows as Approved, not Recorded.
    - Whoever may approve records above the limit without waiting; whoever recorded an expense may reverse it on the same business date, otherwise only an approver.
    - The category action lives in the payables feature (its client form can't import the accounting feature's model), though the table is chart data in the accounting schema and needs `accounting.manage`.
    - A bank expense needs its reference, as a bank payment to a vendor does.
    - A VAT-registered vendor's bill line may carry no VAT (VAT-exempt goods such as vegetables); 15.1 refused it as off rate.
    - Found, not changed: presigned uploads sign the size but not the content type, for every upload kind, so a browser could PUT another type under a key made for an allowed one.

### Unit 15.3 — Cash drawer and money out in the night audit
- **Depends on:** 15.2, 4.9, 4.10 (night audit), 4.11 (reports) · **Covers:** new FR-28.3
- **Build:**
  - `cash_transfer` (deposit to or withdrawal from the bank, journaled) and `cash_count` (one per business date: expected, counted, by note or total, difference, reason, journal entry for the difference). The expected amount from the day's cash movements in every feature (folio payments and refunds, city-ledger and vendor payments, expenses, transfers) through each feature's `index.ts`.
  - Night audit: pre-checks for expenses waiting for approval and the drawer not counted; `daily_stat` gains money out; the night audit report workbook (ADR-041) and its screen gain Money out and the estimated profit.
  - Permissions `cash.count`, `cash.transfer`; actions and docs.
  - Screens: Finance → Cash (today's expected cash and its parts, count by note, bank deposits).
- **Tests:** the expected amount from seeded movements in every feature; a difference needs a reason and is journaled; one count per day; the new pre-checks; the report's figures; statistics rewritten on a rerun of the step; RLS; the screens in en and ne.
- **Done when:** the night auditor counts the drawer and the owner's morning report shows money out beside money in. The gate passes, plus the design workflow.
- **Built (Unit 15.3):**
  - Migrations `0136` (generated: `cash_transfer`, `cash_count`, `journal_source` `cash`, the pre-checks `expense_waiting` and `cash_count`, `daily_stat`'s `expenses_minor`, `bills_minor`, `vendor_paid_minor`) and `0137` (RLS, `tenant_isolation`, `partner_scope`, SELECT and INSERT grants; append-only and business-date triggers).
  - `payables/service/cash.ts` (`cashPosition`, `countCash`, `transferCash`, `cashCountOn`), `service/moneyOut.ts` (`moneyOutOn`), `waitingExpenses`; `folioCashSince` and `cityLedgerCashSince` through the folio and city-ledger `index.ts`.
  - Actions `cash.count` and `cash.transfer`; 220 actions in the catalogue.
  - Night audit: the two pre-checks, money out in step 4, the workbook's Money out section with the estimated profit, and the day's money on the night audit page (`dayMoney`).
  - Finance → Cash; the demo seed counts the drawer before each audit.
  - **Deviations:** the drawer lives in `payables` rather than a feature of its own. The expected amount counts what was written after the last count (not by business date), so a payment after the count and an uncounted day both land in the next count. The first count is an opening count (nothing expected, no journal); PRD FR-28.3 updated. The reason is enforced by the server only (the sheet asks for it as soon as the amounts differ). Cash in a foreign currency is counted at its property-currency amount. Tests that start an audit now count the drawer (run test) or acknowledge it (reports test), because every audit has the new pre-check.

### Unit 15.4 — Stores: items, receiving, issues and counts
- **Depends on:** 15.1 · **Covers:** new FR-28.4
- **Build:**
  - New feature `stores` (the name `inventory` is room stock): `store`, `stock_item`, `stock_balance` (item and store: quantity in thousandths, value in minor units), `stock_movement` (append-only: receipt, issue, transfer out and in, waste, adjustment), `stock_count` and its lines. The balance is changed only by the movement service under a row lock, with a CHECK that quantity and value never go below zero.
  - Purchase bill lines can be stock items received into a store (Dr Inventory). Issues at moving average cost, the last unit taking the rounding so value reaches zero with quantity.
  - The storekeeper role (`property_member` role enum, PRD §3 column, rbac) and permissions `stores.read`, `stores.manage`, `stores.issue`, `stores.count`, `stores.request` (used in 15.5).
  - Screens: Operations → Stores (stock on hand and value, at or below reorder level, an item's movements), issue, transfer and waste sheets, the count screen. Reports `stock_on_hand`, `stock_movements`, `consumption`.
- **Tests:** average cost over receipts at different prices; an issue over the balance refused; rounding leaves zero value at zero quantity; the count's adjustments and journals; concurrent issues never go negative (`pg`); append-only movements; RLS; the screens in en and ne.
- **Done when:** a storekeeper receives rice on a vendor's bill, issues it to the kitchen and counts the store at month end. The gate passes, plus the design workflow.
- **Built (Unit 15.4):**
  - Migrations `0138` (generated: `store`, `stock_item`, `stock_balance`, `stock_movement`, `stock_count`, `stock_count_line`, their enums, `purchase_bill_line`'s `stock_item_id` and `store_id`, `journal_source` `stores`, `property_role` `storekeeper`, `report_name`'s three stock reports) and `0139` (RLS, `tenant_isolation`, `partner_scope`; SELECT, INSERT and UPDATE on stores, items and balances, SELECT and INSERT on movements and counts; append-only and business-date triggers).
  - `features/stores`: the movement engine (`service/movements.ts`), stores and items (`service/catalog.ts`), accounts by code (1300 Inventory, 3000 Owner's equity), the reports' queries; `src/utils/quantity.ts` shared with payables.
  - Actions `stores.store.save`, `stores.item.save`, `stores.opening`, `stores.issue`, `stores.transfer`, `stores.waste`, `stores.count`; 227 actions in the catalogue.
  - Payables: a bill line can be a stock item received into a store; cancelling such a bill returns its stock.
  - Operations → Stores and Stores → Count; reports `stock_on_hand`, `stock_movements`, `consumption` (new report column kind `quantity`); the storekeeper role (PRD §3 STK).
  - **Deviations:** opening stock (stock without a bill, Dr Inventory, Cr Owner's equity) was added, because a hotel starting with StayFlo already has stock and a count on an empty store would value it at nothing. A cancelled bill's stock goes back out at today's average cost, refused once a store holds less than the bill brought in; the difference from what it cost is journaled to the item's account. A count is recorded in one go (no saved draft). A vendor credit note doesn't move stock: returning goods is a credit note plus a write-off. The stock reports need `reports.read`, which the storekeeper doesn't have (it would show revenue); the Stores screen shows them stock on hand and each item's movements. Stock found where a store held none is valued at the item's last cost in.

### Unit 15.5 — Kitchen requisitions, recipes and food cost
- **Depends on:** 15.4, 5.2 (menu), 14.4 (event meals) · **Covers:** new FR-28.5
- **Build:**
  - `stock_requisition` and its lines (requested, issued), issued through the 15.4 service; `recipe` (menu item, portions it makes) and `recipe_line` (stock item, quantity).
  - Dish cost and food cost % on the menu; the food cost report (expected from delivered KOT items and served event plates, actual from issues to the kitchen); the night audit report's food cost line.
  - Screens: the kitchen's requests (a side on the kitchen screen or its own page), the storekeeper's queue, a recipe sheet on the menu item.
- **Tests:** part issues and their balances; recipe cost at current average cost; expected use from seeded orders and plates; a sale moves no stock; permissions; the screens in en and ne.
- **Done when:** the chef asks for stock from the kitchen and the owner sees each dish's cost and the kitchen's waste. The gate passes, plus the design workflow.
- **Built (Unit 15.5):**
  - Migrations `0140` (generated: `stock_requisition`, `stock_requisition_line`, `recipe`, `recipe_line`, `stock_requisition_status`, `stock_movement.requisition_id`, `report_name` `food_cost`) and `0141` (RLS, `tenant_isolation`, `partner_scope`; SELECT, INSERT, UPDATE on requisitions, and DELETE too on recipes).
  - `stores/service/requisitions.ts` (ask, issue in part or full, close, withdraw) over the movement engine's shared `issueLines`; `service/recipes.ts` (save, unit costs, recipe costs, the food cost report's query, the day's kitchen issues).
  - Actions `stores.requisition.create`, `.withdraw`, `.issue`, `.close` and `stores.recipe.save`; 232 actions in the catalogue.
  - Restaurant & kitchen → Stock requests; Stores → Recipes and food cost; the menu's Food cost column; report `food_cost`; the night audit workbook's Food cost section.
  - **Deviations:** the kitchen's requests have their own page (in the Restaurant & kitchen group, and linked from Stores) rather than a side of the kitchen display, which is a live ticket board. Recipes are written with `menu.manage`, the permission that already edits the menu, and read with `stores.read`; dish costs and the recipe sheet live on a Stores page the menu's Food cost column links to. A requisition is always the kitchen's. Whoever asked may withdraw it only while nothing is issued; after that the storekeeper closes it. The food cost report applies today's recipes to the whole range, and values expected use at what the period's kitchen issues cost. The night audit's food cost is what was issued to the kitchen that day, not what was used.

### Unit 15.6 — Pooled event equipment and event costs
- **Depends on:** 14.2, 15.2 · **Covers:** new FR-28.6
- **Build:**
  - `equipment_item` (pooled, quantity owned) and `event_session_equipment` (session, item, quantity). A trigger in a custom migration locks the item's row and refuses confirmed sessions that overlap in time and together book more than is owned; open events warn through the service.
  - `expense.event_id` and `purchase_bill_line.event_id`; event costs and margin on the event page and in the events report.
  - Screens: Settings → Venues gains Shared equipment; the event form's sessions pick equipment with what is free shown.
- **Tests:** the overlap sum refused for confirmed and warned for tentative; concurrent confirms never exceed what is owned (`pg`); costs and margin from seeded expenses; the screens in en and ne.
- **Done when:** two trainings on the same day can't both be promised the hotel's only projector, and each event shows what it earned after costs. The gate passes, plus the design workflow.
- **Built (Unit 15.6):** as planned (ARCHITECTURE §7.20, migrations 0142–0143). Deviations and decisions:
  - Use is the peak at any instant, not the sum of every overlap; the same rule in the trigger, the service and the form.
  - Owning fewer than is already booked is allowed: confirmed events then show the warning rather than blocking the change.
  - A switched-off item stays on events that already book it and can't be added anew.
  - Costs and margin are shown only with `payables.read`; revenue is the estimate until the event is closed, then the posted charges.
  - Events offered on an expense or bill line: open ones and those that ended within 60 days, lost excluded. A stock line can't belong to an event (it is costed when issued).

## Phase P16 — Day use (daycation)

Planned 2027-01-01, after P15. Decisions behind it: a day-use stay is a reservation (guest, folio, payments and invoice unchanged) with a time slot and no nights; the room is assigned when it is booked; the database guards rooms by time as well as by night, because an empty date range overlaps nothing and would bypass ADR-005; a day-use stay past the check-in time holds one of that night's rooms of its type until it checks out; day use is left out of occupancy and ADR. ADR-044.

### Unit 16.1 — Rooms held by time
- **Depends on:** 2.4 (assignment), 2.7 · **Covers:** new FR-29.1
- **Build:** `room_assignment.held tstzrange` filled for every assignment (check-in time on arrival to check-out time on departure, in the property's time zone; a late check-out extends it) with a second gist exclusion on `(room_id, held)`; a backfill for existing assignments; `reservation.kind overnight | day_use` with `slot_start`, `slot_end`; the night hold for a day-use stay past the check-in time through the inventory service. An audit of every query that assumes a stay has nights (in house, arrivals, departures, folio closing, reports), listed in the unit's notes.
- **Tests:** a day-use stay overlapping an in-house stay or another day-use refused by the database; a late check-out that runs into a day-use refused; the night hold taken and returned; the backfill; concurrency (`pg`).
- **Done when:** no room can be given to two guests at the same time of day. The gate passes.

### Unit 16.2 — Booking, checking in and billing day use
- **Depends on:** 16.1, 1.4 (rates), 4.2 (posting) · **Covers:** new FR-29.2
- **Build:** day-use packages per room type (hours or an end time, price, extra hour price); day use on the walk-in and new reservation screens (date, package, a free room for the slot); the charge at check-in (`DAYUSE` charge code, room revenue) posted once; extra hours at check-out; conversion to an overnight stay.
- **Tests:** the charge posts once; extra hours; conversion takes the night and the audit posts it; the screens in en and ne.
- **Done when:** the desk can sell a room from 10:00 to 16:00 on the phone and bill it. The gate passes, plus the design workflow.

### Unit 16.3 — Day use in the night audit, housekeeping, tape chart and reports
- **Depends on:** 16.2, 3.2 (housekeeping tasks), 4.9, 4.10 (night audit) · **Covers:** new FR-29.3
- **Build:** the blocking pre-check; the turnover task at check-out; time blocks on the tape chart; day-use stays in the front desk lists; day-use rooms and revenue in the statistics, reports and the night audit report, occupancy and ADR with and without them.
- **Tests:** the audit refuses with a day-use guest in the house; the turnover task; statistics with and without day use; the screens in en and ne.
- **Done when:** day use is as visible and as safe as any stay. The gate passes, plus the design workflow.

---

## Dependency overview

```mermaid
flowchart LR
  U01["0.1 cleanup"] --> U02["0.2 db tooling"] --> U03["0.3 tenancy"] --> U04["0.4 tenant + action"]
  U04 --> U05["0.5 RBAC"] --> U06["0.6 properties"]
  U04 --> U07["0.7 outbox/worker"]
  U01 --> U08["0.8 money/BS"]
  U06 --> P1["P1 inventory and rates"]
  U07 --> P1
  P1 --> P2["P2 reservations and front desk"]
  P2 --> P3["P3 housekeeping"]
  P2 --> P4["P4 finance"]
  U08 --> P4
  P3 --> P4
  P4 --> P5["P5 restaurant and KOT"]
  P5 --> P6["P6 migration"]
  U06 --> P7["P7 platform"]
  P4 --> P7
  P7 --> P8["P8 international (8.1 markets, INR)"]
  P8 --> P9["P9 OTA channel manager (9.1–9.5, priority)"]
  P9 --> P10["P10 direct booking site"]
  P8 --> P11["P11 compliance and finance"]
  P9 --> P12["P12 commercial tools"]
  P11 --> P12
  P11 --> P13["P13 reporting at scale"]
  P12 --> P14["P14 guest services and events"]
  P5 --> P14
  P11 --> P15["P15 money out and stores"]
  P14 --> P15
  P2 --> P16["P16 day use"]
  P15 --> P16
```

## Phase 3 roadmap (epic level; Phase 2 is split into units P9–P14 above)

| Epic | Phase | Notes |
|---|---|---|
| Full POS (outlets, bar tabs, tables and floor plans, walk-in billing, minibar stock) | 3 | Extends MVP room service (P5). Posts to folios through the posting service. Kitchen printers via the hardware hub. |
| Spa, concierge & transport | 3 | Banquets and events moved to Phase 2 as P14 (Units 14.2–14.4). |
| Purchase orders; bar and minibar stock | 3 | Vendors, expenses, stores and recipe costing moved to Phase 2 as P15 (Units 15.1–15.6). Bar and minibar stock come with the full POS. |
| HR, shifts, payroll | 3 | |
| CRM, loyalty, messaging, upsells, reputation | 3 | |
| Public API `/api/v1`, webhooks, hardware hub | 3 | Route handlers over the existing services. API keys per org. |
