# StayFlo HMS — Architecture

> Audience: senior and principal engineers reviewing the system design.
> Companion documents: [PRD.md](./PRD.md) (what and why) and [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) (build order).
> Status: **Built through Unit 12.4.** Unit 11.2 (India GST e-invoicing) is paused until the rules are confirmed; Unit 13.1 (read replica and MIS dashboards) is next. Decisions are recorded as ADRs in [§10](#10-architecture-decision-records).

## Contents

1. [System context & goals](#1-system-context--goals)
2. [High-level design & topology](#2-high-level-design--topology)
3. [Request & Server Action lifecycle](#3-request--server-action-lifecycle)
4. [Folder architecture & dependency boundaries](#4-folder-architecture--dependency-boundaries)
5. [Multi-tenancy, isolation & RBAC](#5-multi-tenancy-isolation--rbac)
6. [Database schema design](#6-database-schema-design)
7. [Critical flows](#7-critical-flows)
8. [Async processing: outbox, BullMQ, worker](#8-async-processing-outbox-bullmq-worker)
9. [Cross-cutting concerns](#9-cross-cutting-concerns)
10. [Architecture Decision Records](#10-architecture-decision-records)

---

## 1. System context & goals

StayFlo HMS is a multi-tenant SaaS for hotel groups. It launches in Nepal and India and works in any country through per-property markets (ADR-029). A **tenant** is a hotel group: one Clerk Organization (`orgId`) that owns one or more **properties** (hotels).

**Architectural goals, in priority order**

1. **Correctness of money and inventory.** No double-booked rooms, no lost or edited ledger entries, and gap-free invoice numbers. These are enforced by the **database**, not only by application code.
2. **Tenant isolation.** One tenant can never read or write another tenant's data. This is enforced in two layers: application scoping and Postgres Row-Level Security (RLS).
3. **Operability.** Long-running work (night audit, imports, exports) is asynchronous, idempotent, resumable and observable.
4. **Incremental delivery.** Feature-sliced modules with strict boundaries, so ~50 small vertical units can land independently.
5. **Keep the boilerplate stack.** Next.js App Router, Clerk, Drizzle, Tailwind/shadcn, next-intl, Vitest, Playwright.
6. **External systems at arm's length.** Payment gateways, the channel manager and tax authorities sit behind provider interfaces (ADR-012, ADR-030). Sync traffic (ARI, bookings, invoice sync) runs only in the worker, through the outbox. A user's own setup step may call a partner directly, as a short read with a timeout (connecting and checking a gateway or the channel manager, reading its catalogue for mapping). Callbacks are accepted only as signed webhooks that are checked again before anything changes. A partner outage delays sync; it never corrupts inventory or money.

**Scope as built.** The MVP (P0–P8) is the operational PMS core (ADR-001). Phase 2 (P9–P12) is built on top of it: the OTA channel manager (§7.5), hotel websites with online booking and custom domains (§7.6), IRD CBMS real-time sync (§7.7), the city ledger (§7.8), multi-currency group consolidation (§7.9), group blocks (§7.10), the partner portal (§7.11), dynamic pricing (§7.12), and Stripe and Razorpay guest payments with StayFlo's own billing outside Nepal (§7.13). In scope since the restaurant phase (P5): the menu, room QR ordering by guests, staff room-service orders, kitchen order tickets (KOT) and billing of delivered orders to the folio (PRD M20, ADR-026). **Not built:** India GST e-invoicing (Unit 11.2, paused), the read replica and MIS dashboards (Unit 13.1, next), and the Phase 3 epics (PRD §6): full POS (multiple outlets, bar tabs, table floor plans, walk-in restaurant billing), recipe and inventory costing, HR/payroll, CRM and the public API.

---

## 2. High-level design & topology

```mermaid
flowchart LR
  subgraph Clients
    B["Staff browser<br/>desktop and tablet"]
    M["HK attendant<br/>mobile browser"]
    SA["StayFlo support<br/>super-admin"]
    G["Guests<br/>room QR menu, hotel websites"]
    PT["Partners<br/>agency and company portal"]
  end

  subgraph Vercel["Vercel"]
    NX["Next.js 16 app<br/>RSC + Server Actions<br/>proxy.ts: Clerk + next-intl + site hosts"]
    WH["Route handlers<br/>/api/webhooks/*"]
  end

  subgraph Worker["Worker container - Railway or Fly"]
    RL["Outbox relay"]
    WK["BullMQ workers<br/>default, night-audit, imports,<br/>exports, payments, channels"]
    SC["Job schedulers<br/>11 repeatable jobs (§8.1)"]
  end

  PG[("Managed Postgres 16<br/>RLS, btree_gist")]
  RD[("Managed Redis<br/>TCP, BullMQ, website rate limits")]
  S3[("S3-compatible storage<br/>imports, exports, PDFs, photos")]
  CK["Clerk<br/>identity, orgs, impersonation"]
  PAY["Guest payment gateways<br/>Khalti, Fonepay, Stripe, Razorpay<br/>(each hotel's own account)"]
  CM["Channex<br/>OTAs behind it (ADR-030)"]
  BILL["StayFlo's Stripe<br/>subscriptions outside Nepal"]
  EM["Resend<br/>transactional email"]
  GOV["IRD CBMS (Nepal)<br/>NRB exchange rates"]
  HOST["Vercel domains API<br/>hotels' own domains"]
  OBS["Sentry + Better Stack"]

  B --> NX
  M --> NX
  SA --> NX
  G --> NX
  PT --> NX
  NX --> CK
  NX -->|"Drizzle, pooled"| PG
  NX -->|"presigned URLs"| S3
  NX -->|"website rate limits"| RD
  NX -->|"payment links, lookup"| PAY
  NX -->|"Checkout, portal"| BILL
  NX -.->|"setup: connect, catalogue"| CM
  CK -->|"svix webhooks"| WH
  PAY -->|"returns, signed webhooks"| WH
  CM -->|"signed booking webhooks"| WH
  BILL -->|"signed webhooks"| WH
  WH --> PG
  RL -->|"poll outbox"| PG
  RL -->|"queue.add jobId=outbox.id"| RD
  WK --> RD
  WK -->|"Drizzle, direct"| PG
  WK --> S3
  WK -->|"poll, verify, refund"| PAY
  WK -->|"ARI push, booking fetch, ack"| CM
  WK --> EM
  WK -->|"invoice sync, daily rates"| GOV
  WK --> HOST
  SC --> RD
  NX -.-> OBS
  WK -.-> OBS
```

| Component | Responsibility | Scaling notes |
|---|---|---|
| Next.js on Vercel | UI (RSC), Server Actions (all internal mutations), webhooks | Stateless. Uses the provider's **pooled** endpoint (PgBouncer or equivalent, transaction mode; ADR-028). Only `SET LOCAL` and `set_config(…, true)` are used, which are transaction-scoped and so pooling-safe. |
| Worker container | Outbox relay, BullMQ consumers, repeatable schedulers | 1–N replicas. The relay uses `FOR UPDATE SKIP LOCKED`, so multiple replicas are safe. Per-queue concurrency is configurable. |
| Managed Postgres 16 (ADR-028) | System of record. RLS, exclusion constraints, ledger triggers | Single primary. A read replica for reports is planned in Unit 13.1. |
| Redis | BullMQ queues, and the hotel websites' fixed-window rate limits (`src/server/rateLimit.ts`, `rl:` prefix). **Never** a source of truth. | Losing Redis loses only in-flight jobs, which the outbox re-dispatches. The rate limits fail open (ADR-031). |
| S3-compatible storage (AWS S3, Backblaze B2 or Cloudflare R2; ADR-027) | Import uploads, export files, invoice PDFs, guest ID scans, group logos, website photos (Unit 10.1) | Private buckets, short-lived presigned URLs, object key prefix `org/{orgId}/…`. Buckets are storage targets set up in /admin, plus the `S3_*` env bucket as fallback; each stored reference names its target. |
| Clerk | Identity, org membership, coarse org roles, impersonation | The app mirrors orgs and members via webhooks for joins and foreign keys. |
| Channex (ADR-030) | Fans StayFlo's availability, rates and restrictions out to the OTAs, and sends their bookings back | Sync runs only in the worker, within Channex's rate limit; the app calls it only for setup (connect, check, catalogue). Its webhooks are verified, stored raw and acknowledged at once; work happens in jobs (§7.5). |
| Guest payment gateways (ADR-012, ADR-040) | Khalti and Fonepay (NPR), Razorpay (INR) and Stripe (most other currencies), on each hotel's own merchant account | The app creates payment links and looks payments up; the worker polls waiting intents. Returns and webhooks are never trusted alone: the provider's lookup decides (§7.13, §9). |
| StayFlo's Stripe (ADR-040) | StayFlo's own subscriptions for groups outside Nepal | App only: Checkout, the customer portal, and one signed webhook (`/api/webhooks/stripe-billing`). |
| Resend, IRD CBMS, NRB, Vercel domains | Email (ADR-032), Nepal invoice sync (ADR-034), daily exchange rates (§7.9), hotels' own domains (ADR-033) | Called only by the worker, each behind its own seam and through the outbox. |

**Code sharing:** the worker is a second entrypoint (`src/workers/index.ts`) in the same repo. It imports the same Drizzle schema and domain services, but never UI or `next/*`. It is built with `tsup`/`tsx` into its own container image.

### 2.1 Database environments

The topology above is the production target. Deployed environments use a managed Postgres meeting ADR-028 (for example Neon); no provider is fixed yet. Their URLs are set in the host's environment variables (Vercel for the app, the worker host for `DATABASE_URL_DIRECT`), never in the repo.

| Environment | Database | Connection | Started by |
|---|---|---|---|
| Production / preview | Managed Postgres 16 (ADR-028) | App: pooled endpoint in `DATABASE_URL`. Worker: unpooled endpoint in `DATABASE_URL_DIRECT`. SSL required. | Hosting provider env vars |
| Local dev (`npm run dev`, `worker:dev`, `db:migrate`, `db:studio`) | Docker Compose Postgres 16, database `stayflo_dev` | `postgresql://postgres:postgres@127.0.0.1:5433/stayflo_dev` (`.env`), no SSL. `idle_in_transaction_session_timeout` is 30 s. | `scripts/dev-db.sh` (creates and migrates the database) |
| Concurrency tests (`*.pg.test.ts`) | Same container, database `stayflo_test` | `TEST_PG_URL=postgresql://postgres:postgres@127.0.0.1:5433/stayflo_test` | `docker compose up -d postgres`; a service container in CI |
| `build-local`, e2e | PGlite server (with `btree_gist`) | `127.0.0.1:5432`, in memory, gone when the command exits | The npm script itself |
| Integration tests (`*.int.test.ts`) | In-process PGlite, one per file | None (no TCP) | `createTestDb()` in `tests/support/db.ts` |

**Connecting a SQL client** (VS Code Postgres extension, psql, TablePlus) to local dev: host `127.0.0.1`, port `5433`, user and password `postgres`, database `stayflo_dev`, SSL off. `postgres` is a superuser and bypasses RLS (§5.2), so a client sees every tenant's rows. To see what the app sees, run `SET ROLE stayflo_app` plus the tenant settings `withTenant()` applies. The append-only rules (ADR-008) apply to manual edits too.

---

## 3. Request & Server Action lifecycle

Every internal mutation is a Server Action created with one factory, `action()` (`src/server/action.ts`). There are no hand-rolled actions.

```mermaid
sequenceDiagram
  autonumber
  actor U as Staff user
  participant P as proxy.ts
  participant SA as Server Action via action()
  participant T as requireTenant
  participant R as RBAC can()
  participant Z as Zod schema
  participant S as Domain service
  participant DB as Postgres via withTenant
  participant O as outbox table

  U->>P: POST /en/dashboard/{propertySlug}/reservations
  P->>P: next-intl locale routing
  P->>P: clerkMiddleware, auth.protect, org required
  P->>SA: invoke action with FormData or JSON
  SA->>T: auth() gives userId, orgId, orgRole
  T->>DB: load property by slug within org and property_member grant
  T-->>SA: TenantContext with orgId, propertyId, userId, roles, businessDate
  SA->>R: can(ctx, "reservation.create")
  R-->>SA: allowed or Forbidden
  SA->>Z: input.safeParse(raw)
  Z-->>SA: typed input or fieldErrors
  SA->>DB: BEGIN, set app.org_id, SET LOCAL ROLE stayflo_app
  SA->>S: service.create(ctx, tx, input)
  S->>DB: domain writes, constraints enforced
  S->>O: insert outbox event in same tx
  S->>DB: insert audit_log
  DB-->>SA: COMMIT
  SA->>SA: revalidatePath or revalidateTag
  SA-->>U: ActionResult ok with data
```

**Contract**

```ts
// src/server/action.ts (sketch)
type ActionResult<T>
  = | { ok: true; data: T }
    | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]> } };

export const createReservation = action(
  { name: 'reservation.create', scope: 'property', permission: 'reservation.create', input: CreateReservationInput, idempotent: true },
  async ({ ctx, tx, input, audit }) => reservationService.create(ctx, tx, input, audit),
);

// Client call: the slug is a lookup key, propertyId an assertion (TENANT_CHANGED on mismatch, §3.1)
await createReservation({ input, propertySlug, propertyId, idempotencyKey: crypto.randomUUID() });
```

Pipeline order in `action()` (`src/server/action.ts`, Unit 0.4):
1. Context: `requireOrgContext()` or `requireTenant(propertySlug)`, plus the `propertyId` assertion.
2. Permission: `can(ctx, permission)`. A denial writes an `audit_log` row with `outcome = 'denied'` in its own transaction, then returns `FORBIDDEN`. Property-access denials inside `requireTenant` are not audited.
3. Zod: `VALIDATION_ERROR` with `fieldErrors`.
4. Idempotency check: a stored result for `(org, key)` is returned without running the handler. A key used by another user or action returns `IDEMPOTENCY_KEY_REUSED`.
5. Handler inside `withRetry(withTenant(…))`. It receives `audit(entry)` and **must** call it at least once; otherwise the transaction rolls back with `INTERNAL`. For idempotent actions, the JSON result is stored in the same transaction. If a concurrent submission with the same key committed first, this transaction rolls back and returns that stored result.
6. Errors: `DomainError` → its code; known Postgres errors → translated; Next's `redirect()`/`notFound()` are rethrown; anything else is logged, sent to Sentry, and returned as `INTERNAL` with the request ID.

`ActionResult.error.message` is an English fallback. The UI shows a translated message per `code`.

- **`scope`** is `'org'` (group-level, e.g. guests and staff), `'property'`, or `'platform'` (super-admin, under `/admin`).
- **Errors.** Services throw a typed `DomainError`. Codes so far (`src/server/errors.ts`): `RATE_LIMITED` (guest pages, Unit 5.5), `VALIDATION_ERROR`, `UNAUTHENTICATED`, `NO_ORGANIZATION`, `FORBIDDEN`, `NOT_FOUND`, `TENANT_CHANGED`, `IDEMPOTENCY_KEY_REUSED`, `CONFLICT`, `CONSTRAINT_VIOLATION`, `APPEND_ONLY`, `INTERNAL`. Later units add `NO_AVAILABILITY`, `VERSION_CONFLICT` and `ROOM_CONFLICT` (Units 2.2–2.4), and `PERIOD_CLOSED`, `LIMIT_REACHED`. `action()` maps them to `ActionResult`. Postgres errors are translated in one place: `23505` and `23P01` become `CONFLICT`, `23514` and `23503` become `CONSTRAINT_VIOLATION`, `SF001` (append-only trigger) becomes `APPEND_ONLY`. More specific mappings by constraint name (e.g. the `room_assignment` exclusion → `ROOM_CONFLICT`) arrive with their tables. `40001`/`40P01` trigger up to 3 attempts with jittered backoff. Unknown errors go to Sentry, and the user sees a generic error with a request ID.
- **Idempotency.** Mutations with `idempotent: true` require an `idempotencyKey`: a client-generated UUID per form submission, stored in `idempotency_key(org_id, key, user_id, action, response, created_at)`. A replay returns the stored response, which protects against double-clicks and network retries.
- **Reads** use `queries.ts` functions called from RSC. They go through the same `requireTenant()` and `withTenant()` path. No `useEffect` fetching for primary data.
- **Guest actions** (room QR ordering, PRD M20) can't use `action()`, because guests have no Clerk session. They use `guestAction()` (`src/server/guest-action.ts`), which replaces steps 1–2 with the room token, guest verification and a rate limit, and keeps Zod, idempotency, `withTenant`, audit and outbox (§7.4, ADR-026).
- **Partner actions** (the B2B portal, FR-24.2) can't use `action()` either: partners are Clerk users outside the organization. `partnerAction()` (`src/server/partner-action.ts`) replaces steps 2–3 with `requirePartner(memberId)`: the signed-in user's active membership, found by a SECURITY DEFINER lookup, gives the org, property and company account. It keeps Zod, idempotency, `withTenant` (with `app.partner_account_id` set, so restrictive RLS policies apply), audit and outbox (§7.11, ADR-038).
- **Webhooks** (`/api/webhooks/…`: `clerk`, `channels/[provider]`, `khalti`, `fonepay`, `stripe`, `razorpay`, `stripe-billing`) verify the caller first (signature or per-connection secret), then write an outbox event or call a service. The gateway and channel webhooks run in `withTenant()` for the org named in their URL, proven by that property's or connection's own secret, and settle nothing without the provider's lookup. Only the Clerk mirror and StayFlo's billing webhook run in `withSystem()` (ADR-040).
- **Clerk mirror** (`/api/webhooks/clerk`, Unit 0.3): verified with `verifyWebhook` from `@clerk/nextjs/webhooks` and `CLERK_WEBHOOK_SIGNING_SECRET`. `applyClerkEvent` runs in `withSystem()`. Svix delivers at least once and in no guaranteed order, so every write is guarded: Clerk's `updated_at` decides between versions, deletions leave tombstones, and a membership event creates its organization if needed. Responses: 400 bad signature, 500 processing error (Svix retries), 503 secret not set.
- **Sync from Clerk** (Staff page, org admins; `syncMembersFromClerk` in `features/tenancy/clerkResync.ts`): rebuilds the mirror when webhooks were missed (a new or reset database, an endpoint that was down). It reads the organization and every membership from Clerk's Backend API (paged by 100) before opening any transaction, then in one `withSystem()` transaction feeds each one through `applyClerkEvent` (so a sync and a webhook can never disagree) and replays a deletion for every active member Clerk no longer has, which also drops their property roles, as the webhook does. It records one `staff.sync_clerk` audit row with the counts. It is not an `action()` because `stayflo_app` can only read `org_member`; it keeps action()'s checks by hand (tenant from `auth()`, org admin plus `staff.manage` with an audited denial, errors through `toFailure`). Property roles exist only in our database, so a sync never creates them: after a database reset they are granted again on the Staff page.

### 3.1 Tenant context resolution

How a request gets its `orgId`, from the browser to a row that passes RLS. Nothing adds the tenant to the request. Server code reads it from the verified Clerk session where it is needed, and then passes it explicitly as `ctx`. The diagram shows a page read. A Server Action follows the same path inside `action()`.

```mermaid
sequenceDiagram
  autonumber
  actor U as Browser
  participant P as proxy.ts
  participant PG as RSC page or action()
  participant A as auth()
  participant T as requireTenant(), cached
  participant W as withTenant()
  participant DB as Postgres with RLS

  U->>P: GET /ne/dashboard/{propertySlug}/frontdesk with the __session cookie
  P->>P: clerkMiddleware verifies the session JWT with cached JWKS
  alt token expired or missing
    P-->>U: handshake redirect to refresh the token, or redirect to sign-in
  end
  P->>P: auth.protect, then check for an active orgId
  alt no active org on a dashboard route
    P-->>U: redirect to /onboarding/organization-selection
  end
  P->>PG: next-intl routing, request continues with the auth state attached
  PG->>T: requireTenant(propertySlug from route params)
  T->>A: auth()
  A-->>T: userId, orgId, orgRole, act claim, read from the verified token without a network call
  T->>W: bootstrap tx with app.org_id set to the session orgId
  W->>DB: SELECT property by org and slug, plus the property_member grant for userId
  DB-->>T: property row, role and current_business_date, or nothing
  alt unknown slug or no grant
    T-->>PG: page renders notFound, action returns FORBIDDEN
  end
  T-->>PG: TenantContext with orgId, propertyId, userId, roles, businessDate
  Note over T: memoized for this request with React cache, later calls reuse it
  PG->>W: withTenant(ctx, fn)
  W->>DB: BEGIN, set_config app.org_id, SET LOCAL ROLE stayflo_app
  PG->>DB: repo query filtered by ctx.orgId and ctx.propertyId
  DB-->>PG: only rows that pass the RLS policy
  W->>DB: COMMIT, both settings end with the tx
```

**`proxy.ts`: gatekeeping only.**
- `clerkMiddleware` runs only on the routes in its matcher. Today that is the sign-in and sign-up pages, `/dashboard(.*)` and `/onboarding(.*)`, with or without a locale prefix. The proxy skips `/api` entirely, so next-intl doesn't rewrite route handlers to `/en/api/…`.
- It verifies the short-lived session JWT against Clerk's JWKS, which is cached. Setting `CLERK_JWT_KEY` removes the JWKS fetch entirely. An expired token is refreshed through Clerk's handshake redirect.
- It runs `auth.protect()`. Signed-in users with no active org who request a dashboard route are redirected to organization selection.
- It never forwards tenant values in headers.
- `auth()` works only on requests that passed through `clerkMiddleware`. Server Actions POST to the page URL, so they are covered. New authenticated routes must be added to the matcher, as `/admin` is (queue dashboard), and any API route that needs a user.

**`auth()`.**
- It returns the claims `clerkMiddleware` attached to the request: `userId`, `orgId`, `orgRole`, `orgSlug`, and `act` during impersonation. There is no network call.
- `orgRole` can lag behind a role change in Clerk until the token refreshes (about 60 s). Property grants are read from the database on every request, so they are always current.

**`requireTenant(propertySlug)`: property-scoped pages and actions.**
- The tenant comes only from `auth()`. The slug is used only for a lookup inside that org, and it is never trusted on its own.
- The bootstrap lookup runs in an org-scoped transaction with `app.org_id` set from the session, so it is RLS-protected too.
- Access needs Clerk `org:admin` or a `property_member` row.
- Pages under `/dashboard/[propertySlug]` call `requireTenantPage(slug)`. It turns NOT_FOUND **and** FORBIDDEN into the same `notFound()`, so the 404 doesn't reveal whether a slug exists in the org.
- Slugs are unique per org and must not collide with group-level segments. `RESERVED_PROPERTY_SLUGS` in `src/libs/PropertyRouting.ts` (`staff`, `properties`, `settings`, `guests`, `imports`, `billing`, …) is checked by the create input. Add new group-level segments to that list before adding the route.
- Slug and currency are fixed after creation: URLs and ledger amounts depend on them.

**Last-used property (ADR-022).**
- `proxy.ts` sets the `stayflo_last_property` cookie (`<orgId>:<slug>`, httpOnly, one year) whenever a signed-in request hits `/dashboard/<slug>/…`.
- `/dashboard` redirects to that slug only if it belongs to the session's org **and** is in the user's accessible properties. Failing that, it redirects to the user's only property, or lists the properties to choose from.
- The cookie never sets the tenant. A stale or forged value at most fails the accessible-properties check.

**`requireOrgContext()`: group-level routes without a slug.** These are `/dashboard/properties`, `staff`, `guests`, `imports` and `billing`.
- It uses `auth()` only and does no property lookup. It returns an `OrgContext` with `orgId`, `userId`, `orgRole` and `grants`, where `grants` lists the user's property roles. `action({ scope: 'org' })` uses it.
- For an org-scope permission such as `guest.read` or `guest.manage`, a user qualifies with `org:admin`, or if **any** of their property roles grants that permission in PRD §3.
- Org-scope tables carry `org_id` only, so RLS covers them unchanged.

**`requirePlatform()`: `/admin`.** *As built (`src/server/platform.ts`, queue dashboard):*
- It reads Clerk `currentUser().publicMetadata.platformRole` (`support` or `superadmin`; only the Clerk dashboard or backend API can set it) and builds a `PlatformContext`, no tenant. It is memoized per request with `cache()`.
- Anyone else, including a session that carries an impersonation `act` claim, gets `notFound()`, so `/admin` doesn't reveal itself.
- Permissions: `platform.queue.read`, `platform.tenant.read`, `platform.audit.read`, `platform.settings.read`, `platform.tenant.impersonate` (support, superadmin) and `platform.queue.manage`, `platform.tenant.manage`, `platform.settings.manage` (superadmin), per PRD §3 "Platform roles".
- Writes use `platformAction()`: platform session → permission (a platform user without it is audited as denied) → Zod → handler in `withSystem()` with `audit()` → `ActionResult`. Platform audit rows have `org_id` null and `actor_type = 'support'`.
- Reads use `withPlatform(ctx, fn)`, a `withSystem()` that demands a `PlatformContext`. `src/server/platform.ts` is the only file besides the Clerk webhook and the worker that may import `withSystem` (ESLint).
- Tenant data is reached only through impersonation, which creates a normal `TenantContext`, or through `withSystem()`.

**Request memoization with React `cache()`.**
- `requireTenant` and `requireOrgContext` are wrapped in `cache()` from `react`. A layout, a page and its server components can each call them, and the Clerk claim read and the database lookup still run once.
- Pass the slug as a **string**. `cache()` compares arguments by identity, so an object argument would miss the cache on every call.
- The memo lasts for one server request: one RSC render or one Server Action invocation. It is never shared across requests or users.
- The cached value is a plain `TenantContext`. It never holds a `tx`: each `withTenant()` call still opens its own transaction and sets its own `app.org_id`.

**Switching org mid-session.**
- The active org belongs to the Clerk session, and the session cookie is shared by every tab. After `<OrganizationSwitcher>` changes it, every later request from every tab resolves against the new `orgId`. The switcher's `afterSelectOrganizationUrl` sends the current tab to `/dashboard`.
- A stale tab can never reach the previous org's data, because the tenant always comes from the session. Its slug is resolved inside the new org:
  - **The slug doesn't exist in the new org.** `notFound`, with a link back to the property picker.
  - **The slug exists in both orgs.** Slugs are unique only per org, so two groups could both have `kathmandu`. The stale tab would then act on a different hotel without noticing.
- **Guard for the second case:**
  - Property-scoped forms send the `propertyId` they were rendered with as an **assertion only**. `action()` compares it with the resolved `ctx.propertyId`, and on a mismatch returns `TENANT_CHANGED`. The client then reloads.
  - The value is never used as the source of the tenant.
  - A stale read only shows data from an org the user belongs to, with the org and property names in the header.
  - Clerk's `organizationSyncOptions`, which puts the org slug in the URL, was considered and deferred. It lengthens every URL, and the guard above closes the write risk.

*Closed:* `/admin` is in `isProtectedRoute` since the queue dashboard; `requirePlatform()` then 404s anyone without a platform role. (The locale-dropping redirects were fixed in Unit 0.4.)

---

## 4. Folder architecture & dependency boundaries

```text
src/
├── app/[locale]/
│   ├── (marketing)/                     # public landing: sections in src/templates, follows the theme; pricing from `plan` via withAnonymous
│   ├── (guest)/r/[token]/               # public guest QR menu and ordering (no Clerk; ADR-026)
│   ├── (site)/s/[site]/                 # public hotel websites, reached only through {slug}.SITE_DOMAIN (ADR-031)
│   ├── (auth)/
│   │   ├── dashboard/                   # group-level pages: properties, staff, guests, imports, billing, setup
│   │   │   └── [propertySlug]/          # property workspace: front desk, tape chart, HK, folios, audit,
│   │   │                                #   kitchen, waiter, settings/menu…
│   │   ├── onboarding/
│   │   ├── portal/                      # partner portal for agencies and companies (ADR-038)
│   │   └── admin/                       # platform super-admin (outside tenant guard)
│   └── payment/[status]/                # plain result page after a gateway return
├── app/api/webhooks/                    # outside [locale]; proxy.ts skips /api
│   ├── clerk/  channels/[provider]/  stripe-billing/
│   ├── khalti/  fonepay/  stripe/  razorpay/    # guest gateways: browser return (GET), signed webhook (POST)
│   └── gatewayReturn.ts                 # the shared browser return of the link gateways
├── app/api/payments/fake/[ref]/         # the fake gateway's page (development and e2e only)
├── features/<domain>/                   # one folder per bounded context
│   ├── index.ts                         # PUBLIC API: the only import path for other features
│   ├── schema.ts                        # Drizzle tables for this domain
│   ├── model.ts                         # Zod inputs, domain types, enums
│   ├── service/                         # business logic: pure functions + tx-taking services
│   ├── repo.ts                          # scoped queries (always take tx + ctx)
│   ├── actions.ts                       # 'use server' — thin, built with action()
│   ├── queries.ts                       # RSC read functions
│   ├── jobs.ts                          # BullMQ job handlers (imported by worker only)
│   ├── components/                      # domain UI ('use client' where needed)
│   └── *.test.ts / *.int.test.ts
├── server/                              # cross-cutting server kernel (import 'server-only')
│   ├── action.ts  tenant.ts  rbac.ts  db.ts (withTenant/withSystem)  tx.ts  openTransaction.ts
│   ├── outbox.ts  topics.ts  schedulers.ts  jobs.ts  systemContext.ts   # async (§8)
│   ├── audit.ts  errors.ts  storage.ts  storageTargets.ts  secrets.ts  origin.ts
│   ├── planLimits.ts  suspension.ts  platform.ts (withPlatform)  rateLimit.ts  spreadsheet.ts  taxId.ts
│   ├── guest-action.ts                  # guestAction(): public room-QR mutations (ADR-026)
│   ├── partner-action.ts  partnerAccess.ts   # partnerAction(), portal memberships (ADR-038)
├── workers/
│   ├── index.ts                         # boots relay + queues + schedulers
│   └── registry.ts                      # topic → feature job handler map
├── models/Schema.ts                     # re-exports every features/*/schema.ts (drizzle-kit entry)
├── libs/  utils/  components/ui/  locales/{en,ne}.json
```

**Domains (`src/features/`):** `tenancy` (org, property, members, branding), `onboarding` (setup wizard), `dashboard` (property home), `inventory` (room types, rooms, inventory, room status), `rates` (plans, prices, restrictions, pricing rules), `guests`, `reservations` (incl. assignment, tape chart and group blocks), `frontdesk` (check-in/out, registration), `housekeeping`, `maintenance`, `folio` (folios, postings, routing), `payments` (gateways, intents), `accounting` (COA, journal, taxes), `invoicing` (incl. CBMS sync), `night-audit`, `reports`, `restaurant` (menu, room QR codes, kitchen orders/KOT, delivery billing), `imports`, `channels` (channel manager), `website` (hotel websites, online booking, domains), `booking` (website checkout and holds), `notifications` (email), `city-ledger`, `consolidation` (group currency and FX), `partners` (partner portal), `platform` (plans, subscriptions, StayFlo billing, super-admin).

`restaurant` depends on `@/features/folio` (posting on delivery), `@/features/accounting` (charge codes, tax preview), `@/features/reservations` (the checked-in stay), `@/features/inventory` (rooms) and `@/features/tenancy` (business date), always through their `index.ts`. In the other direction, `frontdesk` (check-out guard) and `night-audit` (pre-check) read open orders through `@/features/restaurant`.

**Dependency rules (enforced, not aspirational)**

| Rule | Enforcement |
|---|---|
| `components → actions/queries → service → repo → schema`. Never upward. | Code review + folder convention |
| Inside `src/features/**`, other features are imported **only** via `@/features/<x>` (its `index.ts`). Routes may import feature internals (components, actions, queries) directly, so a barrel never mixes server-only services with client components. A feature whose `index.ts` client UI already uses also gets `server.ts`, its server-only API, imported as `@/features/<x>/server` (Unit 6.4: `guests`, whose index serves the country list and phone formatting to client components). | ESLint `ts/no-restricted-imports`, pattern `@/features/*/*` except `@/features/*/server` |
| `service/`, `repo.ts`, `queries.ts`, `src/server/**` are server-only | `import 'server-only'` at the top. Exceptions in `src/server`: `schema.ts` (loaded by drizzle-kit), `tx.ts` (lint-restricted instead), and the pure `errors.ts` and `rbac.ts`, which the UI also uses for error codes and `<Can>`. Vitest stubs `server-only`. |
| The worker never imports `app/`, `components/`, `next/*` | ESLint override for `src/workers/**` |
| Only `src/server/db.ts` touches the raw `db`. Everything else receives `tx`. | ESLint restricted import of `@/libs/DB`. The driver-agnostic `tenantTransaction`/`systemTransaction` in `src/server/tx.ts` may be imported only by `db.ts` and tests (type imports are fine). |
| `withSystem()` (bypasses RLS) only in the Clerk mirror (webhook and Staff-page sync), the outbox relay (`src/workers/**`), platform admin and StayFlo's Stripe billing webhook (ADR-040) | ESLint restricted import name; each allowed file is listed in `eslint.config.mjs` |
| Cross-domain side effects (e.g. reservation cancelled → release HK task) go through **outbox events**, or explicit service calls inside the same tx when they must be atomic | Review checklist |

Atomic cross-domain calls are allowed when an invariant spans domains. For example, *check-out* must atomically verify `folio` balance = 0 and update `reservations`. In that case the caller passes the same `tx` to the other feature's public service function.

---

## 5. Multi-tenancy, isolation & RBAC

### 5.1 Hierarchy

```text
Clerk Organization (org_…)   = Hotel group = Tenant   ── billing, plan limits, staff identity
 └── property (uuid)         = One hotel              ── timezone, currency, business date, fiscal config
      └── operational data   (rooms, reservations, folios, ledger…)
Group-shared (org-scoped, no property_id): guest profiles, staff, rate-plan copy source, COA template, import templates
```

### 5.2 Isolation: two layers

**Layer 1: application.** Every repo function takes `(tx, ctx)` and filters by `ctx.orgId` (and `ctx.propertyId` for property-scoped tables). `requireTenant()` derives the context **only** from Clerk's session (`auth()`) and the URL slug, never from client input. Property access needs one of two things: Clerk `org:admin`, or a `property_member` row.

**Layer 2: Postgres RLS (backstop).**

```sql
-- every tenant table
ALTER TABLE reservation ENABLE ROW LEVEL SECURITY;   -- not FORCE: see ADR-004
CREATE POLICY tenant_isolation ON reservation
  USING (org_id = current_setting('app.org_id', true))
  WITH CHECK (org_id = current_setting('app.org_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON reservation TO stayflo_app;  -- ledger tables: SELECT, INSERT only
```

```ts
// src/server/db.ts (sketch)
export function withTenant<T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${ctx.orgId}, true)`);
    await tx.execute(sql`set local role stayflo_app`);
    return fn(tx);
  });
}
// withSystem(): no role switch; restricted (lint) to outbox relay, Clerk webhook mirror, platform admin,
// and StayFlo's Stripe billing webhook (ADR-040).
```

- `stayflo_app` is a `NOLOGIN`, non-superuser, non-owner role created in migration `0005_tenant-rls`, which also runs `GRANT stayflo_app TO CURRENT_USER` (Postgres 16+ needs it for `SET ROLE` when the migrating role isn't a superuser, as on most managed Postgres; ADR-028). The connection user (the provider's owner role, or the local `postgres` superuser) bypasses RLS, so **switching role is mandatory**. Without it, RLS is silently a no-op. `src/server/rls.int.test.ts` asserts cross-tenant reads return 0 rows, cross-tenant inserts and moves fail, and nothing leaks past the transaction.
- There are **no default privileges**: each table's grants are listed in its migration, so a forgotten grant fails closed with `permission denied`.
- `stayflo_reject_mutation()` is the shared append-only trigger function (SQLSTATE `SF001`). It guards `audit_log` and most ledger tables; a few have their own guard that allows one narrow change (the full list is in §6.4).
- RLS works at **org granularity**, plus restrictive `partner_scope` policies that narrow a partner's transaction to its own company account (ADR-038). Property-level scoping is enforced in Layer 1, because property grants change often and are user-specific. Putting them in RLS GUCs would add per-request cost for little extra safety: properties within one tenant share an owner.
- **Composite foreign keys** `(org_id, x_id) → x(org_id, id)` on every cross-table reference make it structurally impossible to link a row to another tenant's row.

### 5.3 RBAC

- **Clerk org roles (coarse):** `org:admin` (group owner/admin) has every permission on every property. `org:member` gets nothing until it is granted a property role.
- **Property roles (fine, DB):** `property_member(org_id, property_id, user_id, role, granted_by)`. One user can hold different roles at different properties. Role codes: `general_manager`, `front_office_manager`, `front_desk`, `hk_supervisor`, `hk_attendant`, `accountant`, `night_auditor`, `revenue_manager`, `read_only`, and from Unit 5.1 `kitchen_staff` and `waiter`. The Clerk mirror deletes a user's rows when their membership (or the org) is deleted, so a re-invited user starts without access.
- **Permissions** are code constants (`src/server/rbac.ts`): `PERMISSIONS`, `ROLE_PERMISSIONS: Record<PropertyRole, Set<Permission>>` and `OWN_RECORDS_ONLY` (PRD "own" cells, enforced by services). The matrix is in PRD §3. `rbac.test.ts` parses the PRD table and fails if code and document differ. They aren't stored in the DB, so they are versioned with the code.
- **Where the role comes from:** `requireOrgContext()` loads the user's grants on active properties on every request, so changes apply immediately. `requireTenant()` sets `ctx.role` for the current property, and allows access with `org:admin` or a grant there.
- **Checks:** `can(access, perm)` uses the property role in a property context. In an org context it is true if **any** of the user's property roles grants it. Services acting on one property also call `canOnProperty(access, propertyId, perm)`. `grantableRoles()` encodes FR-2.2: an org admin grants anything; a GM grants everything below GM at their property, and can't change another GM.
- `rbac.ts` is pure, so the `<Can access permission propertyId?>` client component (`src/components/Can.tsx`) reuses it. Server pages pass an `Access` object (`orgRole`, `impersonatorUserId`, `grants`), never the whole context.
- `can()` is checked in `action()` (declarative) **and** used by UI to hide controls. UI hiding is UX only; the action check is authoritative. The staff page (`/dashboard/staff`) shows a role picker only where `grantableRoles` and the service rules allow a change.
- **Restaurant permissions (Unit 5.1, PRD FR-20.1):** `menu.read`, `menu.manage`, `menu.availability`, `room_qr.manage`, `kot.read`, `kot.order`, `kot.prepare`, `kot.cancel`, `kot.deliver`. `kitchen_staff` holds `menu.read`, `menu.availability`, `kot.read`, `kot.prepare`, `kot.cancel`. `waiter` holds `menu.read`, `kot.read`, `kot.order`, `kot.deliver`. Neither gets guest, folio or reservation access: the kitchen order carries a snapshot of the room number and guest name, and `kot.deliver` posts to the folio inside the delivery service (as night audit posts room charges), so a waiter never needs `folio.post`. The PRD §3 matrix has KIT and WTR columns for them, and `rbac.test.ts` checks both against the code.
- **Channel permission (Unit 9.1):** `channel.manage` (GM and org admin) connects, checks, maps, syncs and disconnects the property's channel manager (9.1–9.5).
- **Later permissions (Phase 2):** gateways `payment_provider.manage`; city ledger `city_ledger.read`, `.transfer`, `.payment`, `.write_off`, `.manage` (which also covers partner invitations and negotiated plans, ADR-038); group blocks `group_block.read`, `group_block.manage`; rates and pricing rules `rates.read`, `rates.manage`. Group-only (org admin, never a property role): `org.billing.manage`, `org.branding.manage`, `group.reports.read`, `group.fx.manage`. Hotel websites and IRD CBMS settings use `property.settings.manage`. PRD §3 is the full matrix, checked by `rbac.test.ts`.
- **Guests** are not users. Room QR ordering runs as a synthetic guest context (`userId = guest:<reservation_id>`, no role) that only `guestAction()` creates, and `can()` is never true for it (ADR-026).
- **Partners** (travel agencies and companies, FR-24.2) are Clerk users who never join the organization. A `partner_member` row links one to a company account; `partnerAction()` acts as a synthetic context with no role, so `can()` is never true for it, and the database's `partner_scope` policies limit it to its own account's rows (ADR-038).
- **Platform roles:** Clerk `user.publicMetadata.platformRole ∈ {support, superadmin}`. `/admin` is guarded by `requirePlatform()`. Support access to a tenant uses **Clerk impersonation**: the session carries an `act` claim. `action()` records `impersonator_user_id` in `audit_log` for every write, and certain permissions (`payment.refund`, `night_audit.run`, `invoice.credit_note`, `staff.manage`; `BLOCKED_WHILE_IMPERSONATING` in `rbac.ts`) are **blocked** while impersonating.

---

## 6. Database schema design

### 6.1 Conventions

| Concern | Convention |
|---|---|
| IDs | `uuid` PK, `default gen_random_uuid()`. Clerk IDs (`org_id`, `user_id`) are `text`. |
| Tenant columns | `org_id text not null` on every tenant table. `property_id uuid not null` on property-scoped tables. Both lead every composite index. |
| Money | `bigint` **minor units** (paisa) + `currency char(3)`. Never `numeric`/float in app code. Rates and percentages are integer **basis points** (`rate_bps`, 1300 = 13%). FX rate is `numeric(18,8)`. |
| Time | Instants: `timestamptz`. Hotel dates (stay date, business date): `date` in the **property's local calendar** (AD). Stays: `daterange '[arrival, departure)'`. |
| Audit columns | `created_at`, `created_by`, `updated_at` (mutable tables only), `version int` (optimistic locking on contended aggregates) |
| Soft delete | Not used for operational data. Master data uses `is_active`. The ledger is never deleted. |
| Import tagging | `import_batch_id uuid null` on `room_type`, `room`, `guest`, `reservation`, `menu_category`, `menu_item` |
| Enums | `pgEnum` for closed sets (statuses). Text + check for tenant-configurable codes. |
| Migrations | `drizzle-kit generate` for tables. `drizzle-kit generate --custom` for RLS, exclusion constraints, triggers, roles and extensions. Never edit applied migrations. |

### 6.2 Entity overview

```mermaid
erDiagram
  ORGANIZATION ||--o{ PROPERTY : owns
  ORGANIZATION ||--o{ ORG_MEMBER : has
  ORGANIZATION ||--o{ GUEST : shares
  ORGANIZATION ||--|| SUBSCRIPTION : billed_by
  PROPERTY ||--o{ PROPERTY_MEMBER : grants
  PROPERTY ||--o{ ROOM_TYPE : defines
  ROOM_TYPE ||--o{ ROOM : contains
  ROOM_TYPE ||--o{ ROOM_TYPE_INVENTORY : per_date
  PROPERTY ||--o{ RATE_PLAN : sells
  RATE_PLAN ||--o{ RATE_PRICE : per_date
  RESERVATION }o--|| GUEST : booked_for
  RESERVATION }o--|| ROOM_TYPE : sold_as
  RESERVATION }o--|| RATE_PLAN : priced_by
  RESERVATION ||--o{ RESERVATION_NIGHT : nights
  RESERVATION ||--o{ ROOM_ASSIGNMENT : assigned
  ROOM ||--o{ ROOM_ASSIGNMENT : occupied_by
  RESERVATION ||--o{ FOLIO : bills
  FOLIO ||--o{ FOLIO_POSTING : lines
  FOLIO_POSTING }o--|| CHARGE_CODE : coded
  FOLIO_POSTING }o--o| JOURNAL_ENTRY : journaled
  JOURNAL_ENTRY ||--o{ JOURNAL_LINE : lines
  JOURNAL_LINE }o--|| ACCOUNT : posts_to
  FOLIO ||--o{ INVOICE : invoiced
  PROPERTY ||--o{ BUSINESS_DAY : calendar
  PROPERTY ||--o{ NIGHT_AUDIT_RUN : audits
  NIGHT_AUDIT_RUN ||--o{ NIGHT_AUDIT_STEP : steps
  IMPORT_BATCH ||--o{ IMPORT_ROW : stages
  PROPERTY ||--o{ MENU_CATEGORY : offers
  MENU_CATEGORY ||--o{ MENU_ITEM : groups
  MENU_ITEM }o--|| CHARGE_CODE : billed_as
  ROOM ||--|| ROOM_QR : scanned_by
  RESERVATION ||--o{ KITCHEN_ORDER : orders
  KITCHEN_ORDER ||--o{ KITCHEN_ORDER_ITEM : lines
  KITCHEN_ORDER_ITEM }o--|| MENU_ITEM : of
  KITCHEN_ORDER_ITEM }o--o| FOLIO_POSTING : billed_by
  FOLIO ||--o{ PAYMENT_INTENT : collects
  PAYMENT_INTENT ||--o| PAYMENT : settles_as
  INVOICE ||--o| CBMS_SYNC : synced_by
  PROPERTY ||--o{ CHANNEL_CONNECTION : distributes
  CHANNEL_CONNECTION ||--o{ CHANNEL_MAPPING : maps
  CHANNEL_CONNECTION ||--o{ CHANNEL_BOOKING : receives
  CHANNEL_BOOKING ||--o{ CHANNEL_BOOKING_ROOM : rooms
  CHANNEL_BOOKING_ROOM }o--o| RESERVATION : becomes
  PROPERTY ||--o| WEBSITE : publishes
  PROPERTY ||--o| WEBSITE_DOMAIN : served_at
  PROPERTY ||--o{ COMPANY_ACCOUNT : bills
  COMPANY_ACCOUNT ||--o{ AR_ITEM : owes
  AR_ITEM }o--|| FOLIO_POSTING : transferred_by
  COMPANY_ACCOUNT ||--o{ AR_PAYMENT : pays
  COMPANY_ACCOUNT ||--o{ PARTNER_MEMBER : portal_users
  COMPANY_ACCOUNT ||--o{ RATE_PLAN_ACCOUNT : negotiated
  RATE_PLAN ||--o{ RATE_PLAN_ACCOUNT : sold_to
  RATE_PLAN ||--o{ PRICING_RULE : adjusted_by
  PROPERTY ||--o{ GROUP_BLOCK : holds
  GROUP_BLOCK ||--o{ GROUP_BLOCK_NIGHT : nights
  GROUP_BLOCK ||--o{ GROUP_BLOCK_DEPOSIT : deposits
  RESERVATION }o--o| GROUP_BLOCK : picks_up
  RESERVATION }o--o| COMPANY_ACCOUNT : booked_by
  ORGANIZATION ||--o{ FX_RATE : translates
  PLAN ||--o{ PLAN_PRICE : priced_in
```

### 6.3 Tables by domain

Columns are abbreviated. `org`/`prop` stand for `org_id`/`property_id`, and every table also has the conventional audit columns. **RLS** = the org isolation policy from §5.2.

#### Tenancy & platform (`features/tenancy`, `features/platform`, `server/`)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `organization` | `id text PK` (Clerk org id), `name`, `slug unique null` (a subdomain hook; hotel sites use property slugs, Unit 10.2), `status active/suspended/deleted`, `suspended_at`, `suspended_reason`, `suspended_by` (platform user id), `branding jsonb` (logo key, colors, invoice footer), `clerk_updated_at bigint` (Clerk ms), `deleted_at` | Mirror of Clerk via webhook. `suspended` is set only by StayFlo (§8.4); `stayflo_app` may UPDATE only `name`, `branding` and `updated_at` (column grants, migration 0079), so a tenant can never lift its own suspension. `deleted` is terminal and frees the slug. RLS on `id`. Property creation inserts a placeholder row (`name = id`, `clerk_updated_at = 0`, on conflict do nothing) when the webhook hasn't arrived yet. The webhook then overwrites it, so `stayflo_app` has INSERT on this table, limited to its own org by the policy. |
| `org_member` | `org`, `user_id`, `clerk_membership_id`, `clerk_role`, `display_name`, `email`, `status active/removed`, `clerk_created_at`, `clerk_updated_at` | PK `(org, user_id)`, index `(user_id)`. Mirrored from Clerk membership webhooks. Removal is terminal for that membership id; a re-invite (new id, later `created_at`) reactivates the row. |
| `property` | `org`, `id`, `slug`, `name`, `country char(2)` (ISO alpha-2, fixed; picks the market, ADR-029), `timezone`, `currency char(3)`, `current_business_date date`, `fiscal_calendar` (`nepal` \| `april` \| `gregorian`), `night_audit_time time null` (auto-run), `checkin_time`, `checkout_time`, `tax_id` (PAN, GSTIN or other, in the market's format), `address jsonb`, `settings jsonb`, `is_active`, `onboarded_at timestamptz null` (setup wizard finished; §8.6) | `unique(org, id)` (composite FK target), `unique(org, slug)`, RLS |
| `property_member` | `org`, `prop`, `user_id`, `role property_role`, `granted_by` | PK `(prop, user_id)`, FK `(org, prop)` → `property`, FK `(org, user_id)` → `org_member`, index `(org, user_id)`, RLS |
| `audit_log` | `id`, `org null`, `prop null`, `actor_user_id`, `actor_type user/system/support/guest/partner` (guest: room QR, ADR-026; partner: portal, ADR-038), `impersonator_user_id`, `action`, `outcome succeeded/denied`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `reason`, `request_id`, `at` | **Append-only trigger**. Index `(org, entity_type, entity_id)`, `(org, at desc)`. RLS (platform reads via `withSystem`). |
| `idempotency_key` | `org`, `key uuid`, `user_id`, `action`, `response jsonb`, `created_at` | PK `(org, key)`. TTL purge job (7 days). |
| `outbox` | `id uuid`, `org null` (defaults to the transaction's `app.org_id`; null for platform events), `topic`, `payload jsonb`, `dedupe_key null`, `available_at`, `dispatched_at null`, `attempts`, `last_error` | Partial index `(available_at) where dispatched_at is null`. Partial unique `(coalesce(org, ''), topic, dedupe_key) where dedupe_key is not null`: per org, so one tenant's key can't block another's. RLS: `stayflo_app` has only `INSERT`, with a policy that the row's org is the transaction's org. The relay (owner, `withSystem`) reads and updates it. |
| `job_run` | `idempotency_key text PK` (the outbox id), `org null`, `topic`, `payload jsonb`, `status running/succeeded/failed/dead`, `attempts`, `last_error`, `result jsonb`, timestamps, `finished_at` | Partial index on `status='dead'` for the admin DLQ UI. RLS `tenant_isolation`; `stayflo_app` has SELECT and UPDATE, so a tenant job marks its own row succeeded in the transaction with its effects. |
| `plan` | `code PK`, `name`, `max_properties null`, `max_rooms null` (null: no limit), `features jsonb`, `price_minor` (monthly), `currency`, `sort` | Platform catalogue, seeded by migration 0081 (`starter`, `professional`, `group`). No RLS; `stayflo_app` has SELECT only. `features` is `{}` in the MVP: every plan has every module (§8.5). |
| `plan_price` | `plan_code`, `currency char(3)`, `price_minor > 0` | PK `(plan_code, currency)`. The INR and USD prices for groups billed through StayFlo's Stripe (Unit 12.4, ADR-040); `plan.price_minor` stays the NPR price. Seeded by migration 0119 (placeholders). No RLS; `stayflo_app` has SELECT only. |
| `subscription` | `org PK`, `plan_code`, `status trialing/active/past_due/cancelled`, `current_period_end`, `provider manual/stripe`, `provider_ref` (Stripe `sub_…`), `provider_customer` (Stripe `cus_…`, kept after cancelling), `currency null` (INR/USD while on Stripe) | Seam for `BillingProvider`. RLS `tenant_isolation`; `stayflo_app` has SELECT only, so a group can't change its own plan. Trigger `organization_start_trial` inserts the trial (§8.5). Unique `provider_ref`; CHECK `subscription_stripe` (a Stripe subscription has a ref and a currency). On Stripe, only the billing webhook writes it (§7.13). *Deviation:* no `suspended` status; suspension is `organization.status` (§8.4). |

#### Inventory (`features/inventory`)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `room_type` | `org`, `prop`, `id`, `code`, `name`, `base_occupancy`, `max_occupancy`, `max_adults`, `max_children`, `sort`, `is_active`, `import_batch_id` | `unique(prop, code)`, `unique(org, id)`, `unique(org, prop, id)` (target of `room`'s FK). CHECKs: code `^[A-Z0-9][A-Z0-9-]{0,9}$`; max 1–20, base and adults 1..max, children 0..max−1. |
| `room` | `org`, `prop`, `id`, `room_type_id`, `number`, `floor`, `hk_status clean/dirty/inspected/pickup`, `service_status in_service/out_of_order/out_of_service`, `features text[]`, `is_active`, `import_batch_id` | `unique(prop, number)`, FK **`(org, prop, room_type_id)`** → `room_type(org, prop, id)` (as built: pins the type to the room's own property, not just the org). Number CHECK as for codes. |
| `room_type_inventory` | `org`, `prop`, `room_type_id`, `stay_date`, `physical int`, `out_of_order int`, `sold int`, `overbook_allowance int`, `stop_sell bool` | PK `(room_type_id, stay_date)`. **`CHECK (sold >= 0 AND out_of_order >= 0 AND sold <= physical - out_of_order + overbook_allowance)`**. Materialized ~730 days ahead by a job. |

*As built (Unit 1.1):* `room_type` and `room` are never deleted. `stayflo_app` has SELECT, INSERT and UPDATE only, and the app deactivates instead (`is_active`). A type can't be deactivated while it has active rooms, and a room can't be added to or reactivated on an inactive type. Assignment checks (Unit 2.4) plug into the room service where marked.

*As built (Unit 1.2):*
- `room_type_inventory` rows run from the property's business date to 729 days after it (730 nights). They are created by `materialize()` (`features/inventory/service/inventory.ts`, an idempotent `INSERT … SELECT generate_series … ON CONFLICT DO NOTHING`): when a room type is created or reactivated, by the daily job, and by a backfill in migration `0015` for types that existed before. Extra CHECKs: `physical >= 0` and `overbook_allowance between 0 and 99`. No DELETE grant; past nights are history.
- **Deviation from the plan ("emit outbox `inventory.recompute`"):** `physical` is recomputed **in the same transaction** as the room change (create, bulk add, move between types, deactivate, reactivate), from the business date on, and only for the affected types in ascending id order. An async recompute could hit the capacity CHECK after the user had been told "saved" and then fail forever; in the transaction, a change that would oversell a night is refused with `CONFLICT` naming the nights (`fieldErrors.nights`), like FR-3.3's out-of-order rule. The CHECK stays the backstop for a booking that commits in between.
- Overbooking allowance (FR-4.4): `inventory.set_overbook_allowance` (permission `rates.manage`) sets it for a type over an inclusive night range between the business date and the horizon, refusing a value below what is already sold. UI: `/dashboard/[propertySlug]/inventory` (rooms-left grid, 14 nights per page, read with `rates.read`).

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `room_status_log` | `org`, `prop`, `room_id`, `field`, `from`, `to`, `by`, `at` | Append-only |

#### Rates (`features/rates`)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `rate_plan` | `org`, `prop`, `id`, `code`, `name`, `parent_id null`, `derivation none/percent/amount`, `derivation_value int` (bps or minor), `meal_plan EP/CP/MAP/AP`, `cancellation_policy jsonb`, `tax_inclusive bool`, `bookable_online bool` (sold on the hotel website, Unit 10.2), `is_private bool` (a negotiated plan, sold only to its accounts, 12.2), `pricing_floor_bps null` (−9000..0) and `pricing_ceiling_bps null` (0..10000) (limits on pricing rules, 12.3), `sort`, `is_active` | `unique(prop, code)`. `CHECK (parent_id is null) = (derivation = 'none')`. No derivation cycles (service check, depth ≤ 2). |
| `rate_price` | `org`, `prop`, `rate_plan_id`, `room_type_id`, `stay_date`, `amount_minor`, `extra_adult_minor`, `extra_child_minor`, `base_amount_minor null` (the staff price while rules adjust the night), `rule_bps` (the applied adjustment), `locked bool` (rules skip it) (Unit 12.3) | PK `(rate_plan_id, room_type_id, stay_date)`. Only base (non-derived) plans have rows. CHECK `rate_price_rule`: `(rule_bps = 0) = (base_amount_minor is null)`, and a locked night is never adjusted. `amount_minor` is always the selling price (ADR-039). |
| `rate_restriction` | `org`, `prop`, `rate_plan_id null`, `room_type_id null`, `stay_date`, `min_los`, `max_los`, `cta`, `ctd`, `stop_sell` | Unique `(prop, coalesce(plan), coalesce(type), stay_date)`. Null means "all". |
| `pricing_rule` | `org`, `prop`, `id`, `rate_plan_id` (a base plan), `room_type_id null` (null: all), `name`, `kind occupancy/lead_time`, `min_value null`, `max_value null` (occupancy in bps 0–10000, lead time in days 0–730), `adjustment_bps` (−9000..10000, not 0), `is_active` (created off) | Composite FKs to `rate_plan` and `room_type`. CHECKs on bounds and adjustment. RLS, restrictive `partner_scope` refusing partners. Unit 12.3, §7.12, ADR-039. |

*As built (Unit 1.3):*
- `rate_plan` also has `sort` and timestamps. `derivation_value` is a `bigint`: basis points for `percent` (−9 999 to 10 000, never 0 in the UI) and minor units of the property currency for `amount`. The parent is a composite FK `(org_id, property_id, parent_id)`, so a plan can only follow a plan of the same property.
- "Depth ≤ 2" means one level of derivation: a parent must be an active **base** plan, and a plan that others follow stays a base plan. That also rules out cycles. The service checks this under row locks and explains it (`fieldErrors.parentId` / `pricing`); trigger `rate_plan_derivation_depth` (migration `0017`) is the backstop and raises `check_violation`.
- A derived nightly price is `derivePrice(parent, derivation)` in `features/rates/model.ts`: parent ± basis points (rounded half-up) or ± amount; a result ≤ 0 can't be sold. The rate grid and availability search (Units 1.4, 1.5) use it.
- `cancellation_policy` (`features/rates/policy.ts`): `non_refundable`, or `free_until` N days or hours before arrival, then a fee of the first night, the full stay, a percentage (bps) or a fixed amount (minor units as a digit string, since jsonb has no bigint). Fees are charged by cancellation (Unit 2.3) and no-show (night audit).
- No DELETE grant: plans are deactivated. A base plan can't be deactivated while active plans follow it, and a derived plan can't be reactivated under an inactive parent.
- UI: `/dashboard/[propertySlug]/rates/plans` (read with `rates.read`, edit with `rates.manage`). The side-sheet form plumbing (`Field`, `describedBy`, `useActionForm` with messages in the `Forms` namespace) moved from the inventory feature to `src/components/form/`, so every feature's forms share it.

*As built (Unit 1.4):*
- `rate_price`: amounts are `bigint` minor units (`amount > 0`, extras `>= 0`), with composite FKs to the plan and the room type. Trigger `rate_price_base_plan` (migration `0019`) refuses a price row for a derived plan, backing up the service's `CONFLICT ratePlanId: derived`. A night without a row has no price and can't be sold on that plan. No DELETE grant: prices are overwritten, never removed. If a base plan later becomes derived (Unit 1.3), its old rows stay but are ignored, because a derived plan's prices always come from its parent.
- `rate_restriction`: the uniqueness is `UNIQUE NULLS NOT DISTINCT (property_id, rate_plan_id, room_type_id, stay_date)` instead of the `coalesce` index (Postgres 15+), so `ON CONFLICT` can target it. An all-empty row is refused by a CHECK: clearing deletes the rows, so this table has a DELETE grant. Rows that apply to a stay are merged by `mergeRestrictions()` in `features/rates/model.ts`: the highest min LOS, the lowest max LOS, and any CTA, CTD or stop-sell. Availability search (Unit 1.5) reuses it. `room_type_inventory.stop_sell` (Unit 1.2) is not used by the UI; stop-sell lives here.
- Edits cover an inclusive night range with a weekday mask (0 = Sunday, as `extract(dow)`), between the business date and the inventory horizon. Each is one batched statement: an `INSERT … SELECT generate_series … ON CONFLICT DO UPDATE` to set prices, or an `UPDATE` to adjust existing prices by ± % (rounded half away from zero, like `percentOf()`) or ± amount. An adjustment that would take any price to 0 or below is refused, naming the nights. Bulk edits write one audit entry describing the edit, not every previous price.
- UI: `/dashboard/[propertySlug]/rates?plan=&from=&nights=14|30`. **Deviations from the plan:** bulk editing uses the side sheet, not a dialog (DESIGN.md: no modals for routine edits). The grid is not virtualized: at most 30 nights × the property's room types is a few hundred cells. Base-plan cells are edited in place (Enter or blur saves, Escape cancels, arrow keys move); derived plans are read-only and computed with `derivePrice()`.

*As built (Unit 1.5):*
- `quote()` (`features/rates/quote.ts`) is pure: the caller passes the stored prices (the plan's own, or its parent's for a derived plan), the restriction rows by date and the room type's occupancy limits. It reports **every** problem, not the first: occupancy over `max_occupancy`/`max_adults`/`max_children`; min and max LOS read on the arrival night only; CTA on the arrival night; CTD on the departure day (not a stay night); stop-sell and a missing price on any stay night. A derived plan adjusts the room price only; extra-adult and extra-child charges come from the base plan unchanged. Guests beyond `base_occupancy` are charged adults first.
- Taxes go through `computeTaxes()` in the new `features/accounting` (an interface stub returning no lines until Unit 4.1). `quote()` calls it once per night, as night audit will post, and sums the lines by tax code. A tax-inclusive plan's total is the subtotal; otherwise taxes are added. *Since Unit 4.1:* the request carries the room charge code's taxes, lines are summed by tax code version, and the total is the subtotal plus the lines not included in the price.
- `searchAvailability(ctx, {arrival, departure, adults, children})` (`features/rates/availability.ts`, `server-only`) reads active room types, active plans (a derived plan only while its parent is active), inventory counters, prices and restrictions in five queries, then quotes in memory. Rooms left = the lowest `physical − out_of_order + allowance − sold` over the stay nights (0 for a night with no inventory row), with a flag when that relies on the overbooking allowance. A stay is limited to 30 nights, from the business date to the inventory horizon. Reads only, so it is a query, not an `action()`.
- UI: `/dashboard/[propertySlug]/availability` (`rates.read`, so front desk has it), the search in the URL. `AvailabilityPanel` takes the search and an optional `onSelect` from its host, for the booking form in Unit 2.2. `features/rates` gets its `index.ts` when that first cross-feature import arrives (knip rejects unused exports).

#### Guests & reservations (`features/guests`, `features/reservations`, `features/frontdesk`)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `guest` | `org`, `id`, `first_name`, `last_name`, `email`, `phone`, `nationality`, `id_doc_type`, `id_doc_number`, `passport_no`, `visa_no`, `dob`, `address jsonb`, `company`, `notes`, `vip`, `marketing_consent`, `id_scan_keys text[] ≤ 4`, `import_batch_id` | Group-shared (no `prop`). Index `(org, lower(email))`, `(org, phone)`, `(org, lower(last_name), lower(first_name))`. PII columns (numbers and ID scans) gated by `guest.pii.read`. Staff must give first name, phone and nationality (`CreateGuestInput`/`UpdateGuestInput`); imported rows need only a first name (`ImportedGuestInput`). ID scans live under `org/{orgId}/id_scan/` (guests belong to every property), are uploaded through `requestGuestIdScanUpload` and opened through the audited `openGuestIdScan` (`guest.id_scan_viewed`). |
| `reservation` | `org`, `prop`, `id`, `confirmation_no`, `guest_id`, `room_type_id`, `rate_plan_id`, `arrival date`, `departure date`, `stay daterange GENERATED`, `adults`, `children`, `status confirmed/checked_in/checked_out/cancelled/no_show`, `source walk_in/phone/email/ota/direct/import/portal`, `channel_ref`, `channel` (the OTA's name, 9.5), `group_code`, `group_block_id null` (a pick-up of a group block, 12.1), `company_account_id null` (booked by a partner account, billed to it, 12.2), `guarantee`, `special_requests`, `hold_expires_at` (website hold, 10.3), `contact_language en/ne` (website bookings' email language, 10.3), `cancelled_at`, `cancel_reason`, `version int`, `import_batch_id` | `unique(prop, confirmation_no)`. `CHECK (departure > arrival)`. CHECK `reservation_hold` (a hold only on a `direct` booking that is confirmed or cancelled), CHECK `reservation_contact_language`. Index `(prop, arrival)`, `(prop, departure)`, `(prop, status)`, gist `(prop, stay)` for tape-chart range queries. |
| `confirmation_sequence` | `org`, `prop` (PK), `prefix` (3 capitals, e.g. `POK`), `next_value` (from 100001) | The next confirmation number per property (`POK-100001`), taken under the row lock at the end of the booking transaction, so a rolled-back booking gives its number back. |
| `reservation_night` | `org`, `prop`, `reservation_id`, `stay_date`, `rate_plan_id`, `amount_minor`, `currency`, `posted_posting_id null` | PK `(reservation_id, stay_date)`. **Rate snapshot.** Night audit posts from here, and `posted_posting_id` makes posting idempotent. |
| `room_assignment` | `org`, `prop`, `id`, `room_id`, `kind reservation/block`, `reservation_id null`, `block_reason null`, `stay daterange`, `released_at null` | **`EXCLUDE USING gist (room_id WITH =, stay WITH &&) WHERE (released_at IS NULL)`**. `CHECK (kind='reservation') = (reservation_id is not null)`. Out-of-order blocks share the constraint, so a room can't be both OOO and sold. |
| `group_block` | `org`, `prop`, `id`, `name`, `rate_plan_id` (meal plan, tax, cancellation policy), `arrival`, `departure`, `release_date`, `status open/released`, `released_at`, `folio_id` (its house account, for deposits), `contact_name`, `contact_email`, `contact_phone`, `notes`, `version` | CHECK dates (at most 60 nights, release before arrival). UNIQUE `folio_id`. Partial index on open blocks by release date (the hourly sweep). RLS. Unit 12.1, §7.10, ADR-037. |
| `group_block_room` | `org`, `prop`, `block_id`, `room_type_id`, `rate_minor > 0` (the group's nightly price) | PK `(block_id, room_type_id)`. Cascades with the block. |
| `group_block_night` | `org`, `prop`, `block_id`, `room_type_id`, `stay_date`, `held` (0–999, counted in `room_type_inventory.sold`), `picked` | PK `(block_id, room_type_id, stay_date)`. CHECK `picked <= held`: a pick-up never exceeds the block. |
| `group_block_deposit` | `org`, `prop`, `id`, `block_id`, `due_date`, `amount_minor > 0`, `label null`, `reminded_at null` | Paid is computed from payments on the block's house account, earliest due first. Index `(block_id, due_date)`. |
| `registration` | `org`, `prop`, `reservation_id`, `guest_ids uuid[]`, `purpose_of_visit`, `arrived_from`, `next_destination`, `signed_at`, `id_scan_keys text[]` | Check-in record. Supports foreign-guest police reporting fields. |
| `reservation_vehicle` *(Unit 14.1)* | `org`, `prop`, `id`, `reservation_id`, `plate` (as typed), `plate_key` (upper case, Devanagari digits as ASCII, no spaces, hyphens or dots; `@/utils/vehicles`), `kind car/motorbike/jeep_suv/van/bus/other`, `note`, `sort` (its place in the stay's list), `created_by`, `created_at`, `updated_at` | `unique(reservation_id, plate_key)`; at most 5 per stay (service). Index `(prop, plate_key)`. Composite FK to `reservation` ON DELETE CASCADE (import rollback). RLS `tenant_isolation` plus a restrictive `partner_scope` that refuses every row in a partner's transaction (migration `0122`); DELETE granted (a save replaces the list). FR-26.1; no parking spots (parking is first come). |

*As built (Unit 2.1):*
- `guest`: `last_name` may be empty (guests with a single name). Email is stored lowercased and phone normalized (`normalizePhone()`: `+977` added to Nepali mobiles and landlines, `00` → `+`), so the indexes are on the stored values, not `lower(email)`. Prefix search uses `text_pattern_ops` indexes on `(org, lower(last_name), lower(first_name))`, `(org, lower(first_name))`, `(org, email)` and `(org, phone)` (custom migration `0021`). No DELETE grant: erasure will anonymize the row. Search by confirmation number arrives with reservations (Unit 2.2).
- Duplicate warning (FR-5.2): a create with the email or phone of an existing guest fails with `CONFLICT` listing the matches (`duplicates`, `duplicateNames`); the user can open one or resend with `ignoreDuplicates`, which the audit entry records.
- **PII** (`id_doc_number`, `passport_no`, `visa_no`): queries never select it, so a page can't leak it. It leaves the database only through the `guest.reveal_pii` action (`guest.pii.read`), which audits `guest.pii_viewed` on every call; a refused call is audited as denied by `action()`. Changing PII needs `guest.pii.read` too, and a PII field left out of an update keeps its value. Audit entries name changed PII fields (`piiFields`) but never hold the values. The document type is not PII.
- `lookupGuests()` (the picker's type-ahead) is a read-only server function, not an `action()`: it resolves the org from the session and checks `guest.read` itself, and has nothing to audit.
- UI: `/dashboard/guests` (list; the `GuestPicker` is its search box, Enter searches the table) and `/dashboard/guests/[guestId]` (profile, edit in the side sheet). Both need `guest.read`; create and edit need `guest.manage`.

*As built (Unit 2.2):*
- `reservation` also has `rate_override_reason` (set when the booking replaced the quoted price, FR-6.6) and `created_by`. `reservation_night` also has `quoted_minor`: the price the plan quoted that night (0 if it had none), next to `amount_minor`, the price sold. Grants are SELECT, INSERT and UPDATE (no DELETE: cancellation is a status).
- `confirmation_sequence (org, prop PK, prefix, next_value)`: one row per property, created on its first booking. The number is `PREFIX-100001`, the prefix being the first three letters of the property slug (`pokhara` → `POK`). It is taken with `INSERT … ON CONFLICT DO UPDATE … RETURNING` as the last step before inserting the reservation, so it is locked only briefly, and a booking that rolls back gives its number back: numbers stay gap-free (checked by the `pg` concurrency test).
- `folio` (minimal shell, filled out in Unit 4.2): `org`, `prop`, `id`, `reservation_id null`, `window_no 1–9`, `payee_type guest/company`, `payee_name`, `payee_pan`, `status open/settled/closed`; `unique(reservation_id, window_no)`. The FK `(org, prop, reservation_id) → reservation` is in the custom migration `0023`, because `folio` and `reservation` are in different features. A booking opens window 1 in the guest's name.
- The gist index `(prop, stay)` is in `0023` too (Drizzle can't express it).

*As built (Unit 2.4):* `room_assignment` has `start_date`/`end_date` and `stay` **generated** from them (`[start, end)`), `block_type out_of_order/out_of_service`, `block_reason` (3+ characters for blocks) and `created_by`. The room FK is `(org, prop, room_id)` (new `unique(org, prop, id)` on `room`, migration `0026`). Custom migration `0027`: RLS, grants SELECT/INSERT/UPDATE (no DELETE), the exclusion named `room_assignment_no_overlap` with `WHERE released_at IS NULL AND block_type IS DISTINCT FROM 'out_of_service'` (out-of-service blocks only flag a room, FR-3.3, so they stay out of it), a partial gist index `(prop, stay)` for the tape chart, and the trigger `room_assignment_release_only`: an UPDATE may only set `released_at` (`SF001`), so every move, split or trim releases the row and inserts its replacement, keeping the history.

*As built (Unit 2.3):*
- `reservation` gains `no_show_at` (`CHECK (status = 'no_show') = (no_show_at is not null)`) and `cancellation_fee_minor` (the fee a cancel or no-show incurred; only on those statuses). Migration `0024`.
- `reservation_night` gets a DELETE grant (`0025`): a modification redoes the snapshot. The trigger `reservation_night_posted_guard` refuses to delete a posted night or change its date or price (`SF001` → `APPEND_ONLY`), so night audit's postings can't be undone through the snapshot.

#### Housekeeping & maintenance

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `hk_task` | `org`, `prop`, `id`, `room_id`, `business_date`, `type departure/stayover/inspection/turndown`, `assigned_to null`, `status pending/in_progress/done/inspected/skipped`, `notes`, `started_at`, `finished_at`, `finished_by null`, `finished_on_board` | `unique(room_id, business_date, type)`. Index `(prop, business_date, assigned_to)`. |
| `maintenance_ticket` | `org`, `prop`, `id`, `room_id null`, `venue_id null`, `venue_equipment_id null` (a fault in an event venue and its item; the item FK is `ON DELETE SET NULL (venue_equipment_id)`, migration `0131`, so the ticket keeps its venue and the item's name in `asset`), `asset`, `title`, `description`, `priority`, `status open/in_progress/resolved/closed`, `assigned_to`, `block_assignment_id null` | Optionally creates an OOO block |

#### Finance (`features/folio`, `features/payments`, `features/accounting`, `features/invoicing`, `features/night-audit`)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `account` | `org`, `prop`, `id`, `code`, `name`, `type asset/liability/equity/revenue/expense`, `is_active` | `unique(prop, code)`. Seeded from a COA template on property creation. |
| `charge_code` | `org`, `prop`, `id`, `code`, `name`, `category room/fnb/misc/service_charge/tax/payment`, `revenue_account_id`, `is_active` | `unique(prop, code)` |
| `tax_code` | `org`, `prop`, `id`, `code`, `name`, `kind percent/fixed_per_night/fixed_per_person`, `rate_bps`, `amount_minor`, `inclusive bool`, `compound_order int`, `account_id`, `valid_from`, `valid_to` | Non-overlapping validity per code (exclusion on `daterange`) |
| `tax_rule` | `org`, `prop`, `charge_code_id`, `tax_code_id`, `slab_min_minor null`, `slab_max_minor null` | Maps taxes to charge codes, with optional slabs |
| `folio` | `org`, `prop`, `id`, `reservation_id null` (null = house/walk-in account), `window_no`, `payee_type guest/company`, `payee_name`, `payee_pan`, `status open/settled/closed`, `company_account_id null` (the window is billed to the city ledger, Unit 11.3) | `unique(reservation_id, window_no)`. Composite FK `folio_company_account_fk` to `company_account` (custom migration `0108`). |
| `routing_rule` | `org`, `prop`, `reservation_id`, `match_category null`, `match_charge_code_id null`, `target_folio_id`, `valid daterange` | Evaluated at posting time |
| `folio_posting` | `org`, `prop`, `id`, `folio_id`, `business_date`, `kind charge/tax/payment/refund/adjustment/transfer`, `charge_code_id`, `tax_code_id null`, `parent_posting_id null` (tax → base), `quantity`, `unit_amount_minor`, `amount_minor bigint` (signed: + debit to guest, − credit), `currency`, `description`, `reverses_posting_id null`, `reason null`, `source manual/night_audit/payment/transfer/import/city_ledger`, `source_ref`, `journal_entry_id null`, `created_by`, `created_at` | **Append-only** (trigger rejects UPDATE/DELETE, except the one-time set of `journal_entry_id` from null). **Trigger: `business_date` must equal `property.current_business_date`.** Unique `(reverses_posting_id)` (reverse once). Unique `(source, source_ref)` where the source is `night_audit` or `payment` (idempotency). Index `(folio_id)`, `(prop, business_date)`. |
| `payment_gateway` | `org`, `prop`, `id`, `provider khalti/fonepay/stripe/razorpay/fake`, `enabled`, `test_mode`, `updated_by`, `updated_at` | UNIQUE `(prop, provider)`. The credentials themselves are `property_secret` rows (encrypted, §9). Offered only for the property's currency (Units 8.1, 12.4). |
| `payment_intent` | `org`, `prop`, `id`, `folio_id`, `provider khalti/fonepay/stripe/razorpay/fake` (fake: development and e2e, 10.3), `test_mode`, `return_url` (a website booking's page, 10.3), `amount_minor`, `currency`, `status created/pending/succeeded/failed/expired/refunded`, `provider_ref` (Khalti pidx, Fonepay PRN, Stripe Checkout session, Razorpay payment link), `payment_url`, `qr_payload`, `transaction_id`, `failure`, `payment_id null`, `idempotency_key`, `raw jsonb`, `expires_at` | Mutable state machine (not ledger). `unique(provider, provider_ref)`. |
| `payment` | `org`, `prop`, `id`, `folio_id`, `kind` (payment/refund), `method cash/card_terminal/bank/khalti/fonepay/stripe/razorpay/other`, `amount_minor`, `currency`, `original_amount_minor`, `original_currency`, `fx_rate`, `reference`, `refunds_payment_id null`, `reason`, `payment_intent_id null`, `posting_id`, `business_date` | Append-only. Every payment creates exactly one `folio_posting` (kind `payment`). |
| `journal_entry` | `org`, `prop`, `id`, `business_date`, `source`, `source_id`, `memo`, `reverses_entry_id null` | Append-only |
| `journal_line` | `org`, `prop`, `entry_id`, `account_id`, `debit_minor`, `credit_minor` | Append-only. `CHECK (debit_minor >= 0 AND credit_minor >= 0 AND (debit_minor = 0) <> (credit_minor = 0))`. **Deferred constraint trigger: Σdebit = Σcredit per entry at COMMIT.** |
| `invoice_sequence` | `org`, `prop`, `fiscal_year text` (e.g. `2082/83`), `series invoice/credit_note`, `next_no bigint` | PK `(prop, fiscal_year, series)`. Locked `FOR UPDATE` in the issuing tx, so numbers are gap-free. |
| `invoice` | `org`, `prop`, `id`, `series`, `fiscal_year`, `number`, `folio_id`, `ref_invoice_id null` (credit note), `buyer_name`, `buyer_pan`, `totals jsonb` (taxable, VAT, service charge, grand), `issued_at`, `issued_business_date`, `print_count`, `last_printed_at`, `pdf_key` | `unique(prop, fiscal_year, series, number)`. Immutable except `print_count`/`last_printed_at`/`pdf_key` (trigger). |
| `invoice_posting` | `org`, `prop`, `invoice_id`, `posting_id` (PK) | Which postings an invoice or credit note covers; a posting is on at most one. **Append-only.** The ledger refuses to reverse or move a posting on an invoice that hasn't been credited. |
| `cbms_sync` | `org`, `prop`, `invoice_id` (PK; composite FK to `invoice`), `status pending/synced/failed`, `reason null` (`waiting_for_invoice`, `not_configured`, `no_seller_pan`, `credentials`, `invalid`, `no_original`, `unreachable`, `rejected`), `last_code`, `last_error`, `seq`, `attempts`, `realtime`, `last_attempt_at`, `synced_at`, `created_at` | One per Nepal invoice and credit note, created in the issuing transaction. Index `(property_id, status)`. CHECK `synced` ⇔ `synced_at`, `failed` ⇒ `reason`. RLS; SELECT, INSERT, UPDATE (never deleted). Unit 11.1, ADR-034. |
| `company_account` | `org`, `prop`, `id`, `kind company/ota/agency`, `name`, `tax_id null`, `email null` (statements), `address null`, `contact_name null`, `credit_limit_minor null` (null = no limit), `payment_terms_days` (0–365, default 30), `commission_bps null` (agencies, 12.2), `is_active`, `created_by`, timestamps | A city ledger account (Unit 11.3). UNIQUE `company_account_name_unique (property_id, lower(name))`. RLS; SELECT, INSERT, UPDATE (switched off, never deleted). |
| `ar_item` | `org`, `prop`, `id`, `company_account_id`, `folio_id`, `posting_id` (the `transfer` posting; UNIQUE), `amount_minor > 0`, `currency`, `business_date`, `due_date`, `commission_minor` (an agency's commission on room revenue, credited on its statement, 12.2), `description`, `created_by`, `created_at` | What an account owes for one window billed to it. Composite FKs to `company_account`, `folio`, `folio_posting`. Index `(company_account_id, business_date)`. **Append-only** (trigger). |
| `ar_payment` | `org`, `prop`, `id`, `company_account_id`, `method` (cash, card terminal, bank, other), `amount_minor > 0`, `currency`, `reference null`, `business_date`, `journal_entry_id`, `created_by`, `created_at` | Money an account paid, journaled at once (Dr method's account, Cr city ledger). **Append-only**; business-date trigger. |
| `ar_allocation` | `org`, `prop`, `payment_id`, `item_id`, `amount_minor > 0` | PK `(payment_id, item_id)`: how a payment was split over items. **Append-only**. |
| `ar_write_off` | `org`, `prop`, `id`, `item_id`, `account_id` (an expense account), `amount_minor > 0`, `reason`, `commission bool` (the agency commission written off to Commissions when the net is paid, 12.2), `business_date`, `journal_entry_id`, `created_by`, `created_at` | Part of an item that won't be collected (Dr expense, Cr city ledger). **Append-only**; business-date trigger. An item's open amount is its amount − allocations − write-offs. |
| `vendor` | `org`, `prop`, `id`, `name`, `tax_id null`, `vat_registered`, `contact_name null`, `phone null`, `email null`, `address null`, `payment_terms_days` (0–365, default 30), `default_account_id null` (the usual expense), `is_active`, `created_by`, timestamps | Who the property buys from (Unit 15.1). UNIQUE `(property_id, lower(name))`; a VAT-registered vendor needs its tax ID (service). RLS; SELECT, INSERT, UPDATE (switched off, never deleted). |
| `tds_type` | `org`, `prop`, `id`, `name`, `rate_bps` (1–5000), `account_id` (a liability, 2300 TDS payable), `is_active`, timestamps | Accounting feature. TDS rates as data, seeded per market (NP: 1.5%, 15%, 10%; rates for the accountant to confirm); UNIQUE `(property_id, lower(name))`. |
| `purchase_bill` | `org`, `prop`, `id`, `vendor_id`, `bill_number` (the vendor's), `bill_date` (≤ business date), `business_date`, `due_date`, `subtotal_minor`, `vat_minor`, `total_minor`, `currency`, `note null`, `attachment_key null` (a photo of the paper bill, 15.2), `journal_entry_id`, `created_by`, `created_at` | CHECK total = subtotal + VAT; UNIQUE `(vendor_id, lower(bill_number))`. **Append-only**; business-date trigger. |
| `purchase_bill_line` | `org`, `prop`, `bill_id`, `line_no`, `account_id` (expense, or an asset with no system key), `expense_category_id null` (picked by category, whose account it must be, 15.2), `stock_item_id null`, `store_id null` (stock received into a store, charged to Inventory, 15.4; both or neither, never with a category), `description`, `quantity_milli`, `unit_price_minor`, `amount_minor`, `vat_minor` | PK `(bill_id, line_no)`. **Append-only**. |
| `vendor_payment` | `org`, `prop`, `id`, `vendor_id`, `method` (cash, bank, other), `amount_minor > 0` (before TDS), `tds_type_id null`, `tds_base_minor`, `tds_minor` (0 without a type), `reference null`, `currency`, `business_date`, `journal_entry_id`, `created_by`, `created_at` | **Append-only**; business-date trigger. |
| `ap_allocation` | `org`, `prop`, `payment_id`, `bill_id`, `amount_minor > 0` | PK `(payment_id, bill_id)`. **Append-only**. |
| `vendor_credit` | `org`, `prop`, `id`, `bill_id`, `account_id`, `credit_number null`, `amount_minor > 0` (before VAT), `vat_minor`, `reason`, `business_date`, `journal_entry_id`, `created_by`, `created_at` | A vendor's credit note on one bill. **Append-only**; business-date trigger. A bill's open amount is total − allocations − credits, or 0 once cancelled. |
| `bill_cancellation` | `org`, `prop`, `bill_id` (PK), `reason`, `business_date`, `journal_entry_id` (the reversal), `created_by`, `created_at` | Only for a bill with nothing paid or credited. **Append-only**; business-date trigger. |
| `expense_category` | `org`, `prop`, `id`, `name` (2–60), `name_ne null`, `account_id` (an expense account), `sort_order` (0–999), `is_active`, timestamps | Accounting schema, payables service (Unit 15.2). What the desk picks when it spends; seeded per market with the chart (12 in Nepal) and backfilled by `0135`. UNIQUE `(property_id, lower(name))`. RLS; SELECT, INSERT, UPDATE (switched off, never deleted). |
| `payables_setting` | `prop` (PK), `org`, `expense_approval_limit_minor ≥ 0`, `updated_at` | The property's expense approval limit. No row: the market default (NP NPR 5,000, IN INR 3,000, else 50). RLS; SELECT, INSERT, UPDATE. |
| `expense` | `org`, `prop`, `id`, `category_id`, `account_id` (the category's when recorded), `total_minor > 0` (VAT included), `vat_minor` (0 ≤ VAT < total), `currency`, `method` (cash, bank, other), `description null` (what it was for: required by the input, absent on expenses recorded before it, migration 0145), `vendor_id null`, `payee null`, `payee_tax_id null`, `reference null`, `note null`, `receipt_key null`, `business_date`, `needs_approval`, `journal_entry_id null`, `created_by`, `created_at` | A quick expense (Unit 15.2). CHECK `needs_approval = (journal_entry_id is null)`; VAT only with a vendor or a payee tax ID. Partial index on waiting ones. **Append-only**; business-date trigger. Status is derived: waiting, approved or rejected (its decision), recorded, reversed (its reversal). |
| `expense_decision` | `org`, `prop`, `expense_id` (PK), `approved`, `reason null` (3–300 when rejected), `business_date`, `journal_entry_id null` (set exactly when approved), `decided_by`, `created_at` | One per waiting expense; the PK makes a second decision fail. **Append-only**; business-date trigger. |
| `expense_reversal` | `org`, `prop`, `expense_id` (PK), `reason`, `business_date`, `journal_entry_id` (the reversal), `created_by`, `created_at` | One per journaled expense. **Append-only**; business-date trigger. |
| `cash_transfer` | `org`, `prop`, `id`, `direction` (`deposit`/`withdrawal`), `amount_minor > 0`, `reference`, `note`, `business_date`, `journal_entry_id`, `created_by`, `created_at` | Cash to or from the bank (Unit 15.3), journaled between Cash on hand and Bank. **Append-only**; business-date trigger. |
| `cash_count` | `org`, `prop`, `id`, `business_date`, `previous_count_id` (null: the opening count), `opening_minor`, `cash_in_minor`, `cash_out_minor`, `banked_minor`, `expected_minor`, `counted_minor`, `difference_minor`, `notes` (jsonb, by note), `coins_minor`, `reason`, `journal_entry_id`, `counted_by`, `counted_at` | The drawer counted (Unit 15.3). One per `(prop, business_date)` and one successor per count; CHECKs on the sums, the opening count (nothing expected) and the difference (a reason, and a journal entry exactly when it isn't 0). **Append-only**; business-date trigger; FK to `business_day`. |
| `store` | `org`, `prop`, `id`, `name`, `name_ne`, `is_active` | A place that holds stock (Unit 15.4). Switched off, never deleted, and not while it holds stock. |
| `stock_item` | `org`, `prop`, `id`, `name`, `name_ne`, `unit` (`kg`/`litre`/`piece`/`packet`/`bottle`/`box`/`can`/`dozen`), `expense_category_id`, `reorder_level_milli`, `is_active` | Something the stores hold (Unit 15.4); its use is charged to its expense category's account. The unit is fixed once it has moved. |
| `stock_balance` | PK (`store_id`, `item_id`), `org`, `prop`, `quantity_milli`, `value_minor` | What a store holds of an item now (Unit 15.4). Written only by the movement service with the row locked; CHECK quantity and value ≥ 0 and no value without quantity. |
| `stock_movement` | `org`, `prop`, `id`, `store_id`, `item_id`, `kind` (`receipt`/`opening`/`issue`/`transfer_out`/`transfer_in`/`waste`/`adjustment`/`return` (to a vendor on a cancelled bill)/`issue_return` (a department giving issued stock back)), signed `quantity_milli` and `value_minor`, `balance_quantity_milli`, `balance_value_minor`, `currency`, `department`, `reason`, `transfer_id`, `count_id`, `bill_id` (no FK: payables depends on stores), `journal_entry_id`, `requisition_id` (15.5), `business_date`, `created_by` | Every change to a balance (Unit 15.4), with the balance after it; CHECKs on the sign per kind, the department (issues and issue returns only; the checks compare `kind::text`, because Postgres refuses a newly added enum value in the migration's transaction), the reason (waste and adjustments), and the transfer, count and bill links. **Append-only**; business-date trigger. |
| `stock_count` / `stock_count_line` | count: `org`, `prop`, `id`, `store_id`, `reason`, `difference_minor`, `currency`, `business_date`, `journal_entry_id`, `counted_by`; line: PK (`count_id`, `item_id`), `expected_milli`, `counted_milli`, `value_minor` | A store counted in one go (Unit 15.4); each line's difference is an adjustment movement. **Append-only**; business-date trigger on the count. |
| `stock_requisition` / `stock_requisition_line` | requisition: `org`, `prop`, `id`, `store_id`, `department` (kitchen), `status` (`open`/`part_issued`/`issued`/`closed`), `note`, `business_date`, `requested_by`, `last_issued_at`, `closed_at`, `closed_by`, `close_reason`; line: PK (`requisition_id`, `item_id`), `requested_milli`, `issued_milli` (0 to requested), `sort` | A department's request for stock (Unit 15.5). Issued in parts, each part issue movements naming it (`stock_movement.requisition_id`, issues only); closed with a reason. Status changes, never deleted. |
| `recipe` / `recipe_line` | recipe: `org`, `prop`, `id`, `menu_item_id` (unique), `portions` (1–1000), `updated_by`; line: PK (`recipe_id`, `item_id`), `quantity_milli` (the batch's), `sort` | A menu item's recipe (Unit 15.5), for costing only. Lines replaced on each save; a recipe with no lines is deleted. |
| `equipment_item` | `org`, `prop`, `id`, `name` (unique per property, case ignored), `name_ne`, `quantity` (1–9999, how many the hotel owns), `is_active`, `sort` | Shared event equipment that moves between venues (Unit 15.6). Switched off, never deleted. Owning fewer than is booked is allowed and warned. |
| `event_session_equipment` | PK (`session_id`, `item_id`), `org`, `prop`, `quantity` (1–9999) | What an event session books of shared equipment (Unit 15.6). Replaced with the event's sessions on each save. Trigger `event_session_equipment_owned` (and `event_session_equipment_held` on `event_session`) refuses a venue-holding session whose peak use, with the other holding sessions at the same time, exceeds what is owned (`event_equipment_owned`). |
| `group_setting` | `org` (PK), `reporting_currency`, `nrb_feed`, `updated_by`, timestamps | A group's reporting currency and whether Nepal Rastra Bank's rates are fetched (Unit 11.4). No row: the first property's currency, no feed. RLS; SELECT, INSERT, UPDATE. |
| `fx_rate` | `org`, `id`, `rate_date`, `base_currency`, `quote_currency`, `rate numeric(18,8) > 0` (quote per one base), `source manual/nrb`, `created_by`, timestamps | An exchange rate for a day (Unit 11.4). UNIQUE `(org_id, rate_date, base_currency, quote_currency)`; checks: ISO codes, base ≠ quote. Reference data, not ledger: SELECT, INSERT, UPDATE, DELETE. RLS. |
| `business_day` | `org`, `prop`, `business_date`, `status open/auditing/closed`, `opened_at`, `closed_at`, `closed_by` | PK `(prop, business_date)`. FK `(org, prop)` → `property`. At most one `open`/`auditing` row per property (partial unique index). RLS. Grants: SELECT, INSERT, UPDATE (never deleted). Defined in `features/tenancy/schema.ts`, because property creation opens the first day (today in the property's time zone). Night audit (Unit 4.10) uses it through `@/features/tenancy`. |
| `night_audit_run` | `org`, `prop`, `id`, `business_date`, `trigger manual/scheduled`, `status pending/running/succeeded/failed`, `started_by`, `started_at`, `finished_at`, `error` | Partial unique `(prop, business_date) where status in ('pending','running','succeeded')` |
| `night_audit_step` | `run_id`, `step`, `status`, `attempts`, `output jsonb`, `finished_at` | PK `(run_id, step)` |
| `night_audit_ack` | `org`, `prop`, `business_date`, `check`, `item_id`, `note`, `acknowledged_by`, `acknowledged_at` | PK `(prop, business_date, check, item_id)`: a pre-check item someone chose to leave for the audit (FR-14.1). FK to `business_day`. **Append-only.** |
| `daily_stat` | `org`, `prop`, `business_date`, `rooms_available`, `rooms_sold`, `room_revenue_minor`, `occupancy_bps`, `adr_minor`, `revpar_minor`, `arrivals`, `departures`, `no_shows`, `expenses_minor`, `bills_minor`, `vendor_paid_minor` | PK `(prop, business_date)`. Written by night audit. Money out since Unit 15.3 (0 for days closed before). |
| `report_export` | `org`, `prop`, `id`, `report` (a report, `night_audit` for night audit's workbook, or the retired `revenue`), `from_date`, `to_date` (≤ 366 days), `format`, `locale en/ne`, `status`, `file_key`, `row_count`, `bytes`, `error`, `requested_by` (a user, or `system`), `night_audit_run_id null`, `finished_at` | One export made by the `report.export` job and stored in S3; the reports page lists them. CHECK: succeeded exactly when `file_key` is set. |

#### Partners (`features/partners`; §7.11, ADR-038)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `partner_member` | `org`, `prop`, `id`, `company_account_id`, `email` (lowercase), `name`, `user_id null` (set when claimed), `status invited/active/revoked`, `invited_by`, `claimed_at`, `revoked_at` | One person's access to one account's portal. UNIQUE `(company_account_id, email)`. CHECKs tie `user_id` and `revoked_at` to the status. Revoked, never deleted. RLS and restrictive `partner_scope`. |
| `rate_plan_account` | `org`, `prop`, `rate_plan_id`, `company_account_id`, `created_by` | PK `(rate_plan_id, company_account_id)`: the negotiated plans an account may book. A private plan is sold only to these accounts. |

#### Distribution (`features/channels`, Units 9.1–9.5; §7.5)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `channel_connection` | `org`, `prop`, `id`, `provider channex/fake`, `status draft/active/paused/error/disconnected`, `test_mode`, `partner_property_id`, `partner_property_name`, `last_checked_at`, `last_ok_at`, `last_error`, `error_since` (9.5, kept by a trigger), `connected_by`, `disconnected_at` | `unique(org, prop, id)` (FK target for mappings and bookings). Partial unique `(prop, provider) WHERE status <> 'disconnected'`: one live connection per partner. CHECK `fake` only in test mode; CHECK `disconnected_at` set exactly when disconnected. RLS; the app role has no DELETE (a connection is disconnected, never deleted). The API key is the `property_secret` `channex.credentials`, deleted on disconnect. `catalog jsonb` + `catalog_fetched_at` (set together): the partner's rooms and rates as last read (9.2). Unit 9.1. |
| `channel_mapping` | `org`, `prop`, `id`, `connection_id`, `channel_room_code`, `channel_rate_code` (null: a room row), `room_type_id`, `rate_plan_id`, `occupancy`, `markup_bps`, `active`, `updated_by` | Composite FKs to the connection, room type and plan. Partial uniques: a channel room maps once and a room type is sold as one channel room (room rows); a channel rate maps once (rate rows). CHECK a room row has no plan, occupancy or markup; occupancy 1–20; markup −5000…10000 bps. Configuration, not ledger: the app role may DELETE (saving replaces a connection's rows for codes in the catalogue). Unit 9.2. |
| `channel_ari_dirty` | `org`, `prop`, `connection_id`, `room_type_id`, `rate_plan_id` (null: the room's availability), `stay_date`, `dirty_since` (`clock_timestamp()`) | Composite FKs to the connection, room type and plan. `unique(connection, room_type, rate_plan, stay_date) NULLS NOT DISTINCT`: a night waits once, however often it changes. Work queue, not history: the app role may DELETE (the push deletes what it sent). Unit 9.3. |
| `channel_sync_log` | `org`, `prop`, `id`, `connection_id`, `started_at`, `duration_ms`, `dirty_rows`, `items`, `rejected`, `rejections jsonb` (`{code, date, reason}`, first 20), `error` | Indexes `(connection, started_at)` and `(started_at)`. CHECK counts ≥ 0. One row per push that reached a result (sent, refused, or a permanent failure); a transient failure rolls back and retries without a row. SELECT and INSERT only for the app role; the nightly platform job prunes rows over 30 days. Unit 9.3. |
| `channel_booking` | `org`, `prop`, `id`, `connection_id`, `booking_id`, `revision_id`, `kind new/modify/cancel` (null: unreadable), `ota_name`, `ota_code`, `guest_name`, `arrival`, `departure`, `rooms`, `amount_minor`, `commission_minor`, `currency`, `received_at`, `payload_ciphertext` + `payload_key_version` (the partner's revision, sealed with the keyring, context `channel_booking:<connection>:<revision>`), `status received/applied/needs_attention/superseded/rejected`, `reason`, `detail jsonb`, `acked_at`, `applied_at`, `resolved_by`, `resolution` | UNIQUE `(connection_id, revision_id)`: a revision pulled twice is stored once. Indexes `(connection, status, received_at)` (the apply queue), `(connection, booking_id, received_at)` and `(property, status)`. CHECK amounts ≥ 0, `needs_attention` has a reason. Append-only: the app role may INSERT and SELECT, and UPDATE only the status columns (`kind`, `status`, `reason`, `detail`, `acked_at`, `applied_at`, `resolved_by`, `resolution`); never DELETE. Unit 9.4. |
| `channel_booking_room` | `org`, `prop`, `connection_id`, `booking_id`, `room_key` (the partner's room ID, else its position), `reservation_id` | PK `(connection_id, booking_id, room_key)`; UNIQUE `reservation_id`; composite FKs to the connection and the reservation. One reservation per OTA room: a later revision of the booking finds its reservations here. Unit 9.4. |

#### Website (`features/website`)

Built in Units 10.1–10.4. Every table is property-scoped, with RLS, the `tenant_isolation` policy and composite FKs `(org_id, property_id)` to `property`.

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `website` | `org`, `prop`, `id`, `slug null` (the site's address, Unit 10.2), `template classic/horizon/courtyard`, `content jsonb` (the draft), `published`, `published_template`, `published_content jsonb`, `published_at`, `published_by`, `pay_at_hotel` (10.3), `updated_by`, `updated_at` | UNIQUE `(property_id)`: one site per property, created empty on first save. CHECK `website_published_copy`: the copy's columns (`published_template`, `published_content`, `published_at`) are set together; CHECK `website_published_needs_copy`: a published site has its copy. The app role has SELECT, INSERT, UPDATE, no DELETE (unpublish clears `published`, keeping the copy). UNIQUE `website_slug_unique (slug)` across tenants; CHECK `website_slug_format`; CHECK `website_published_needs_slug`. Public reads go through `stayflo_resolve_site` (ADR-031). |
| `email_log` | `org`, `prop`, `id`, `dedupe_key`, `kind booking_confirmed/booking_modified/booking_cancelled/staff_alert/statement/deposit_reminder/partner_invite`, `recipient`, `language en/ne`, `reservation_id null`, `provider`, `provider_message_id`, `sent_at` | UNIQUE `(org_id, dedupe_key)`: an email is sent once. Index `(reservation_id)`. RLS `tenant_isolation`; SELECT, INSERT only (a sent email is a fact). Unit 10.3, ADR-032. |
| `website_media` | `org`, `prop`, `id`, `large_key`, `small_key` (both `website_image` references), `width`, `height`, `small_width`, `small_height`, `bytes`, `created_by`, `created_at` | Index `(property_id, created_at)`. CHECK sizes positive and ≤ 4000. SELECT, INSERT, DELETE (a library photo is removed, with its two objects, when nothing uses it). At most 60 per property (service). |
| `website_domain` | `org`, `prop`, `id`, `hostname` (lowercase ASCII, no port), `status pending/active/failed`, `failure_reason null` (`ownership_not_found`, `dns_not_pointing`, `taken`, `rejected`), `token` (the ownership TXT value), `ownership_ok`, `routing_ok` (the last check), `provider_records jsonb null` (what the hosting provider asked for), `provider_added`, `check_seq`, `checks`, `check_deadline`, `last_checked_at`, `verified_at`, `created_by`, timestamps | UNIQUE `(property_id)`: one domain per site. Partial UNIQUE `website_domain_active_unique (hostname) WHERE status = 'active'` across tenants: pending claims may overlap, one goes live. Index `(hostname)`. CHECK format, `failed` ⇔ `failure_reason`, `active` ⇒ `verified_at`. SELECT, INSERT, UPDATE, DELETE (removal deletes the row). Read across tenants only through `stayflo_resolve_site_domain` and `stayflo_domain_claims` (migration `0104`). Unit 10.4, ADR-033. |

#### Restaurant (`features/restaurant`)

Built in Phase P5 (Units 5.2–5.7). Every table is property-scoped, has RLS with the `tenant_isolation` policy, and composite FKs `(org_id, property_id, x_id)`.

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `menu_category` | `org`, `prop`, `id`, `name`, `name_ne null`, `sort`, `is_active`, `import_batch_id` | `unique(prop, lower(name))`. The app deactivates instead of deleting. Only import rollback removes rows (§7.2): DELETE is granted, but a restrictive policy allows it only on imported rows (Unit 6.4, migration 0074). |
| `menu_item` | `org`, `prop`, `id`, `category_id`, `code null`, `name`, `name_ne null`, `description`, `description_ne null`, `charge_code_id`, `price_minor bigint`, `currency`, `avg_prep_minutes int`, `is_veg`, `is_available`, `is_active`, `sort`, `import_batch_id` | `CHECK (price_minor > 0)`, `CHECK (avg_prep_minutes between 0 and 240)`. `unique(prop, code) where code is not null`. FKs to `menu_category` and `charge_code` (the service only accepts `fnb` codes). Grants SELECT, INSERT, UPDATE, and DELETE for import rollback only, as `menu_category`. |
| `room_qr` | `org`, `prop`, `room_id` (PK), `token text`, `rotated_at`, `rotated_by` | `unique(token)`. The token is 32 random bytes, base64url, stored as is so staff can reprint. Rotation replaces it. Created with the room, backfilled for existing rooms. Resolved by `stayflo_resolve_room_qr(token)`, a `SECURITY DEFINER` function granted to `stayflo_app`. It returns only `org_id`, `property_id`, `room_id` for an active room at an active property, so the public route never needs `withSystem()` (ADR-026). |
| `kot_sequence` | `org`, `prop`, `business_date`, `next_no int` | PK `(prop, business_date)`. Locked `FOR UPDATE` in the order transaction, so numbers are consecutive per day (as `invoice_sequence`). |
| `kitchen_order` | `org`, `prop`, `id`, `business_date`, `kot_no`, `room_id`, `reservation_id`, `source guest_qr/staff`, `status placed/preparing/ready/delivered/cancelled`, `guest_name` (snapshot), `note`, `placed_by` (user id or `guest:<reservation>`), `placed_at`, `preparing_at`, `ready_at`, `delivered_at`, `delivered_by`, `cancelled_at`, `cancelled_by`, `cancel_reason` | `unique(prop, business_date, kot_no)`. Index `(prop, status)` and `(reservation_id)`. `CHECK` cancelled ⇔ `cancel_reason`. Trigger: a `delivered` or `cancelled` order can't change (`SF001`). Grants SELECT, INSERT, UPDATE. |
| `kitchen_order_item` | `org`, `prop`, `id`, `order_id`, `menu_item_id`, `name` (snapshot), `charge_code_id` (snapshot), `unit_price_minor` (snapshot), `currency`, `quantity int`, `note`, `posting_id null` | `CHECK (quantity between 1 and 50)`. FK `posting_id` → `folio_posting`. Trigger: only `posting_id` may change, once, from null (as `reservation_night.posted_posting_id`). Grants SELECT, INSERT, UPDATE. |
| `guest_access_attempt` | `org`, `prop`, `id`, `room_id`, `ip_hash`, `kind verify/order`, `ok bool`, `created_at` | Index `(prop, room_id, created_at)` and `(prop, ip_hash, created_at)`. The rate limit counts rows in a sliding window. Pruned after 7 days by a worker scheduler. `ip_hash` is an HMAC of the address, never the address itself. |

Enum changes in this phase: `property_role` gains `kitchen_staff` and `waiter` (Unit 5.1); `audit_actor_type` gains `guest` (Unit 5.5); `posting_source` gains `restaurant`, and `folio_posting_source_unique` is recreated to include it (Unit 5.7). `ALTER TYPE … ADD VALUE` gets its own migration, because a new value can't be used in the transaction that adds it.

#### Imports (`features/imports`)

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `import_template` | `org`, `id`, `entity rooms/guests/reservations/menu_items`, `name` (1–80), `mapping jsonb` (`{ field: { column: heading, format? } }`), `created_by`, `created_at`, `updated_at` | Unique index on `(org, entity, lower(name))`: saving under an existing name (any case) replaces that template. Never deleted (grants SELECT, INSERT, UPDATE); `import_batch.template_id` → `(org, id)`. |
| `import_batch` | `org`, `prop null`, `id`, `entity rooms/guests/reservations/menu_items`, `status uploaded/parsing/parsed/validating/validated/committing/committed/rolling_back/rolled_back/failed/discarded`, `file_key`, `file_name`, `file_format csv/xlsx`, `file_bytes`, `template_id`, `mapping jsonb`, `columns jsonb` (headings as parsed), `counts jsonb`, `error` (a code), `actor jsonb` (Unit 6.4: who commits or rolls back, with their org role and property grants), `blockers jsonb` (what refused the last rollback), `created_by`, `created_at`, `updated_at` | `prop` is null exactly for guests (CHECK). `error` is set exactly when `failed` (CHECK). One active batch per `(org, entity, prop)`: a partial unique index on `(org_id, entity, coalesce(property_id::text, ''))` where the status isn't `committed/rolled_back/failed/discarded`, so guests hold one slot per org. Never deleted (grants SELECT, INSERT, UPDATE). `discarded` (Unit 6.1) ends a batch the user dropped before anything was written. |
| `import_row` | `org`, `batch_id`, `row_no`, `raw jsonb` (cells as text, in `columns` order), `mapped jsonb` (values as validated: what a commit writes), `status pending/valid/invalid/committed/skipped/rolled_back`, `errors jsonb` and `warnings jsonb` (`{ field: code }`, Unit 6.3), `target_id null` | PK `(batch_id, row_no)`; `row_no` is the spreadsheet row (header = 1, so ≥ 2). FK `(org, batch_id)` → `import_batch(org, id)` ON DELETE CASCADE. Index `(batch_id, status)`. Staging data: grants include DELETE, because a re-parse or a discard replaces the rows. |

#### Events (`features/events`; Units 14.2–14.4; §7.14, ADR-042)

`venue`, `event_sequence`, `event`, `event_day` and `event_session` are built (Unit 14.2, migrations `0123`, `0124`); `event_meal`, `event_line`, `event_setting` and the *(14.3)* columns are built (Unit 14.3, migrations `0125`, `0126`); `event_attendee` and the *(14.4)* columns are built (Unit 14.4, migrations `0127`–`0129`). Every table is property-scoped, has RLS with the `tenant_isolation` policy, and composite FKs `(org_id, property_id, x_id)`.

| Table | Key columns | Constraints & indexes |
|---|---|---|
| `venue` | `org`, `prop`, `id`, `category banquet_hall/conference_hall/meeting_room/outdoor/other` (migration `0130`), `name`, `name_ne null`, `capacities jsonb` (layout → seats; theatre, classroom, u_shape, boardroom, banquet, cocktail), `half_day_minor`, `full_day_minor`, `evening_minor`, `currency`, `is_active`, `sort` | `unique(prop, lower(name))`. Deactivated, never deleted. One whole space: a divisible hall is two venues. |
| `venue_equipment` | `org`, `prop`, `id`, `venue_id`, `preset null` (a suggested item's key, named on screen in the reader's language), `name null` (an item typed in), `quantity`, `sort` | Built (migrations `0130`, `0131`). Exactly one of `preset` and `name`; quantity 1–999; ≤ 40 per venue (service). Replaced with the venue's form, keeping the ids of items that stay. ON DELETE CASCADE from `venue`. DELETE allowed. |
| `event_sequence` | `org`, `prop`, `next_no int` | PK `prop`. Locked `FOR UPDATE` when an event is created (as `kot_sequence`). |
| `event` | `org`, `prop`, `id`, `event_no`, `name`, `type training/meeting/conference/wedding/party/other`, `status enquiry/tentative/confirmed/completed/cancelled/lost`, `option_date null`, `organiser_name`, `organiser_pan null`, `company_account_id null`, `contact_name`, `contact_phone`, `contact_email`, `notes`, `special_requests`, `status_reason null`, `version int`, `created_by`; *(14.3)* `folio_id` (its house account), `discount_kind null percent/amount`, `discount_value` (bps or minor units), `discount_reason`, `free_cancel_until date null` (null: the property's default days before the first day), `cancel_fee_kind percent/amount`, `cancel_fee_value`, `cancel_fee_waived_reason null`, `closed_at`, `closed_by`; *(14.4)* `group_block_id null` | `unique(prop, event_no)`, *(14.3)* UNIQUE `folio_id`, *(14.4)* UNIQUE `group_block_id` (a block serves one event; FK `(org, prop, group_block_id)`). CHECK an option date only while tentative; a reason exactly when cancelled or lost; *(14.3)* a discount's kind, value and reason together; a waived fee only when cancelled; `closed_at`/`closed_by` exactly when completed. Index `(prop, status)`. Never deleted (no DELETE grant). *(14.3)* Completed is final in the service (no edit, status move or second close). |
| `event_day` | `org`, `prop`, `id`, `event_id`, `date`, `expected int`, `guaranteed int`, `actual int null` | `unique(event_id, date)`; ≤ 30 per event (service). CHECK headcounts 0–10,000. A save keeps a day's row when its date stays (so 14.3's meals stay on it). ON DELETE CASCADE from `event`. |
| `event_session` | `org`, `prop`, `id`, `event_day_id`, `event_id`, `venue_id`, `starts_at timestamptz`, `ends_at timestamptz`, `during tstzrange GENERATED '[starts_at, ends_at)'`, `layout`, `slot half_day/full_day/evening/custom`, `price_minor`, `blocks_venue bool`, `sort` | CHECK `ends_at > starts_at` and at most 24 hours. A save replaces the event's sessions (DELETE granted). **`EXCLUDE USING gist (venue_id WITH =, during WITH &&) WHERE (blocks_venue)`** (btree_gist). `blocks_venue` is true only while the event is confirmed or completed, set by the service in the status transaction. Index gist `(prop, during)` for the calendar. |
| `event_meal` | `org`, `prop`, `id`, `event_day_id`, `event_id`, `menu_item_id`, `name` (snapshot), `charge_code_id` (snapshot), `unit_price_minor` (snapshot), `serve_at timestamptz`, `planned_plates int`, `served_plates int null`, `note`, `sort`; *(14.4)* `status pending/preparing/ready/served`, `preparing_at`, `ready_at`, `served_at`, `served_by` | Built (14.3, 14.4). The service accepts only items of a `catering` category (an inactive one only if already on the event) and keeps, for a meal whose date and item stay, its id, price snapshot and kitchen progress. CHECK plates 0–10,000; CHECK `event_meal_status` (each step's time set once reached; served with its plates and who). Moved one step at a time by `event.meal.move` (`kot.prepare`), which locks the event and never posts. Index `(prop, serve_at)` for the kitchen. ON DELETE CASCADE from the day; a save replaces the event's meals. Posts once at close under `event:<id>:meal:<id>`. |
| `event_line` | `org`, `prop`, `id`, `event_id`, `kind package/extra/other`, `description`, `charge_code_id`, `quantity int`, `unit_price_minor`, `dates date[]` (days a package covers, per person), `discount_kind null`, `discount_value`, `discount_reason`, `sort` | Built (14.3). CHECK quantity 1–10,000, price ≥ 0, a package exactly when it has dates, its discount together. The charge code is `misc` or `fnb` and not a cancellation code (service). ≤ 40 per event. Posts once at close under `event:<id>:line:<id>`. |
| `event_setting` | `org`, `prop`, `discount_limit_bps` (default 1000), `free_cancel_days` (7), `cancel_fee_kind`, `cancel_fee_value` (2500 bps) | Built (14.3). PK `prop`; no row means the defaults. Upserted by `event.settings.update` (`property.settings.manage`); no DELETE grant. |
| `event_attendee` | `org`, `prop`, `id`, `event_id`, `name`, `organisation`, `phone`, `email`, `sort` | Built (14.4). ≤ 1,000 per event (service). CHECK text lengths. Index `(event_id, sort)`. ON DELETE CASCADE from `event`. DELETE allowed (a save replaces the list). |

Other changes *(built, Unit 14.3)*: `menu_category.kind room_service/catering` (default `room_service`); `posting_source` gains `event`, with the partial unique index `folio_posting_event_unique` on `source_ref` where it is `like 'event:%'` and the row is neither a split nor a reversal (`source_ref` `event:<event>:session|meal|line:<row>`, `…:discount` for a discounted item's negative line, `event:<event>:cancel`); the event terms are `event_setting`; the accounting template gains revenue account 4400 Banquet & events and charge codes HALL, EVENT_PKG, EVENT_EXTRA (service charge and VAT in Nepal) and EVENT_CXL (VAT only), category `misc`, system keys `event_hall`, `event_package`, `event_extra`, `event_cancellation_fee`, backfilled by `0126` for existing properties.

### 6.4 Database-enforced invariants (summary)

| Invariant | Mechanism |
|---|---|
| A room is never occupied twice for overlapping nights | `room_assignment` gist exclusion constraint (btree_gist) |
| A room type is never sold beyond capacity + allowance | `room_type_inventory` CHECK constraint + conditional update in one tx |
| Ledger is immutable | `BEFORE UPDATE OR DELETE` triggers. `stayflo_reject_mutation` refuses every change on `payment`, `journal_entry`, `journal_line`, `invoice_posting`, the city ledger's `ar_item`, `ar_payment`, `ar_allocation`, `ar_write_off`, `night_audit_ack` and `audit_log`. Guards of their own: `folio_posting` (only its `journal_entry_id` may be set, once), `invoice` (only the print fields), `reservation_night` (frozen once posted), `kitchen_order` and `kitchen_order_item` (once final). Plus `stayflo_app` lacks UPDATE/DELETE grants where nothing may change |
| Journal balances | Deferred constraint trigger per `journal_entry` |
| No postings into closed days | Trigger comparing `business_date` with `property.current_business_date` |
| Gap-free invoice numbers | `invoice_sequence` row lock + same-tx insert (rollback releases the number) |
| No cross-tenant references | Composite FKs `(org_id, id)` + RLS |
| One night audit per day | Partial unique index on `night_audit_run` |
| KOT numbers are consecutive and unique per day | `kot_sequence` row lock + `unique(prop, business_date, kot_no)` |
| A delivered or cancelled order is final | Trigger on `kitchen_order` |
| A group block's pick-ups never exceed what it holds | CHECK `group_block_night_counts` (`picked <= held`), updated in the booking transaction |
| A night adjusted by pricing rules keeps its staff price, and a locked night is never adjusted | CHECK `rate_price_rule` |
| A partner sees only its own company account | Restrictive `partner_scope` RLS policies, keyed on `app.partner_account_id` (ADR-038) |
| A gateway payment posts once | `unique(provider, provider_ref)` on `payment_intent` + the intent row lock in `settleIntent` |
| A Stripe-billed subscription names its Stripe subscription and currency | CHECK `subscription_stripe`, unique `provider_ref` |
| A delivered order is billed exactly once | `folio_posting_source_unique` on `(source = 'restaurant', source_ref = kot:<order>:<charge_code>)` + `kitchen_order_item.posting_id` set once |
| Two confirmed events never share a venue at the same time (ADR-042, Unit 14.2) | `event_session` gist `EXCLUDE (venue_id =, during &&) WHERE (blocks_venue)` |
| A closed event is billed exactly once (ADR-042, Unit 14.3) | `folio_posting_event_unique` on `source_ref like 'event:%'` + the event row lock + the status moving to completed in the same transaction (`events.pg.test.ts`) |

---

## 7. Critical flows

### 7.1 Reservation creation & double-booking prevention

Booking is a two-level guarantee:

- **Type-level counters.** These protect sellable inventory for unassigned bookings, which is how most bookings arrive, including from OTAs (§7.5, Units 9.1–9.5).
- **Room-level exclusion.** This protects physical rooms once a booking is assigned.

```mermaid
sequenceDiagram
  autonumber
  participant A as action createReservation
  participant Q as Quote service
  participant DB as Postgres tx
  participant INV as room_type_inventory
  participant RA as room_assignment

  A->>Q: quote(property, roomType, ratePlan, arrival, departure, occupancy)
  Q->>DB: read prices and restrictions, apply derivation
  Q-->>A: nightly amounts or RESTRICTED
  A->>DB: BEGIN with tenant context
  A->>INV: UPDATE sold = sold + 1 WHERE room_type_id = X AND stay_date in [arrival, departure) AND NOT stop_sell
  alt updated rows = nights and CHECK ok
    INV-->>A: OK, rows locked until commit
  else CHECK violation 23514 or missing rows
    INV-->>A: error
    A-->>A: ROLLBACK, NO_AVAILABILITY
  end
  A->>DB: INSERT reservation, reservation_night snapshot, folio window 1
  opt room chosen now
    A->>RA: INSERT room_assignment with stay range
    alt exclusion violation 23P01
      RA-->>A: ROOM_CONFLICT, whole tx rolls back including inventory
    end
  end
  A->>DB: INSERT outbox reservation.created and audit_log
  A->>DB: COMMIT
```

**Details**

- A single `UPDATE … WHERE stay_date >= $a AND stay_date < $d` locks rows in index order, which gives consistent lock ordering. `40P01` (deadlock) and `40001` are retried by `action()`. The service asserts `rowCount === nights`. Too few rows means the inventory isn't materialized for those dates, which is an error.
- **Modify dates or room type:** in one tx, decrement the old ranges and increment the new ones (always in ascending `(room_type_id, stay_date)` order), re-snapshot the nights, and shrink or extend the assignment range. Optimistic `version` check on `reservation`.
- **Cancel / no-show:** `sold = sold - 1` for the remaining future nights, release the assignment (`released_at = now()`), and apply any cancellation fee posting.
- **Out of order:** insert a `room_assignment(kind='block')` and `out_of_order = out_of_order + 1` on the type rows. If that would oversell, the CHECK rejects it, and the user must move the reservations first.
- **Overbooking:** `overbook_allowance` per room type/date (default 0). Overbooked stays are still assigned strictly at room level, so the tape chart shows them as *unassigned* and the front desk resolves them (walk or upgrade).

*As built (Unit 2.2):*
- The quote is the availability search's own code (`availabilityIn(tx, ctx, search, only)` in `features/rates`), run inside the booking transaction for the one type and plan, so the booking form and the server price a stay the same way. A plan with problems is refused as `CONFLICT` with `fieldErrors.reasons` (`min_los`, `cta`, `occupancy`, …). The quote's `nights` are now also returned with problems, so an override still records what the plan would have charged.
- **Rate override (FR-6.6):** `override {amount, reason}` needs `reservation.override_rate` (checked in the service; `FORBIDDEN` otherwise) and a reason of 3+ characters. It replaces every night's price, and lets nights *without* a price be sold; every other restriction still applies. The reason goes to `reservation.rate_override_reason` and the audit entry, which also records the quoted total.
- **`NO_AVAILABILITY`** is a new `ErrorCode`. The service raises it when the snapshot already shows no room left, or when the `UPDATE` returns fewer rows than nights (a night became stop-sell after the quote; the horizon check means rows always exist). `translatePgError` maps a `23514` on `room_type_inventory_capacity` (a race lost at the CHECK) to the same code, with `fieldErrors.roomTypeId = ['sold_out']`. The booking form re-searches availability when it gets it.
- The audit entry records `overbooked: true` when the sale used the overbooking allowance.
- Room assignment at booking time is left to Unit 2.4 (tape chart and assignment): Unit 2.2 books unassigned.
- `reservation.created` is in `topics.ts` with a no-op, idempotent handler (`features/reservations/jobs.ts`). Guest confirmation emails (Unit 10.3) will hang off it. The channel push uses its own `ari.changed` topic (§7.5).
- **UI composition:** the booking page (`/dashboard/[slug]/reservations/new`, `reservation.create`) uses three features' client components: the availability panel (rates), the guest picker and the new-guest sheet (guests), and the booking form (reservations). Features may not import each other's components, so it is composed by a route-level client component, `reservations/new/BookingWorkspace.tsx`. The panel searches through `lookupAvailability()`, a read-only server function in `features/rates/actions.ts` like `lookupGuests()`. The guest profile gets its stay history the same way: the route passes `<GuestStays>` (reservations) into `GuestProfile` (guests) as a slot. `features/guests/index.ts` now exports only client-safe code (`formatPhone`).
- The reservation page is `/dashboard/[slug]/reservations/[id]` (`reservation.read`). Guest search accepts a confirmation number or its start (`POK-1000`), matching the guest's reservations at any of the group's properties.

*As built (Unit 2.3):*
- **Modify, cancel, no-show** (`features/reservations/service/change.ts`) each `SELECT … FOR UPDATE` the reservation, compare the `version` the user saw (`VERSION_CONFLICT`, a new `ErrorCode`), and bump it. Only a `confirmed` reservation can change (`CONFLICT` with `fieldErrors.status` otherwise); a stay whose arrival is before the business date can be cancelled or marked no-show but not modified.
- **Inventory diff:** `adjustInventory()` runs one `UPDATE … SET sold = sold + CASE WHEN <sell> THEN 1 ELSE -1 END` per room type, types in ascending id order, so concurrent changes lock rows in the same `(room_type_id, stay_date)` order. Same type: only the difference is sold or released. Another type: all old nights are released and all new ones sold. Full nights are named up front (`NO_AVAILABILITY` with `fieldErrors.nights`); the capacity CHECK still decides a race. The `pg` test runs 5 simultaneous edits of one version (1 wins) and 6 extensions into 2 rooms (2 win).
- **Re-quote:** the new stay is quoted like a booking. When type, plan and occupancy are unchanged, nights the guest keeps keep their booked price (and any override and its reason), and only added nights are priced today; otherwise every night is re-priced and an earlier override is dropped. A night already held on the same type is kept even if it is now stop-sell. Restrictions apply to the new stay; a change to the guarantee or special requests alone doesn't re-quote.
- **Fees** (`features/reservations/fees.ts`, pure): non-refundable charges the stay. `free_until` is free before the deadline, at the hotel's clock: for `days`, midnight starting the day N days before arrival; for `hours`, N hours before check-in time (`CHECK_IN_HOUR = 14` until properties have a check-in time). After it the fee is the first night, the stay, a percentage, or a fixed amount capped at the stay. A no-show always pays the fee. Waiving it needs `reservation.override_rate` and is audited with the amount waived.
- Cancel and no-show release the nights from the business date on, set the status, `cancelled_at`/`cancel_reason` or `no_show_at`, and `cancellation_fee_minor`, and emit `reservation.cancelled` (`kind: cancelled | no_show`, `feeMinor` as digits). Its handler is a no-op until Unit 4.2 posts the fee. No-show is allowed from the arrival day.
- **UI:** the reservation page has Modify, Mark no-show (from the arrival day) and Cancel reservation, each in a side sheet. Modify has a review step (`previewModification()`, a read-only server function running the same planning code without writing): a before/after table of nightly prices, and Save stays disabled until a review succeeds and the fields haven't changed since. Cancel and no-show show the policy and fee and confirm with a destructive button (they can't be undone).

*As built (Unit 2.4):*
- **`ROOM_CONFLICT`** (new `ErrorCode`): `translatePgError` maps `23P01` on `room_assignment_no_overlap`; the services raise it first, naming the holders (`fieldErrors.holders`: confirmation numbers or block types).
- **Assign / move / unassign** (`features/reservations/service/rooms.ts`, `room.assign`): lock the reservation, then the room row (`FOR UPDATE`), check what holds the room, then write. `from` (default: arrival, or the business date for a stay in progress) splits the stay: nights before it keep their room, so a mid-stay move gives the reservation two holds; moving back into the previous room joins them. Only rooms of the reservation's type (another type is a modification). Assigning a room flagged out of service is allowed and reported (`outOfService: true`). Each change bumps the reservation's `version`.
- **Rooms follow the stay:** modify, cancel and no-show (Unit 2.3) call `followStay()`: another room type releases every hold; otherwise holds are trimmed to the new stay, and nights added at either end keep the adjoining room when it is free, else they stay unassigned. Cancel and no-show keep only nights before the business date.
- **Blocks** (`room.block`): out of order checks the room is free (`ROOM_CONFLICT`) and that the type isn't sold to capacity on any night (`CONFLICT`, `fieldErrors.nights`, "move reservations first"), then `out_of_order + 1` on those nights. Out of service touches no inventory and only refuses an overlapping out-of-service block. Blocks start on the business date or later and end within the horizon, at most 365 nights. Removing ends a block from the business date (earlier nights stay, as a replacement row) and gives the inventory back. `room.service_status` is not touched: housekeeping (Unit 3.1) derives the current status.
- **Auto-assign** (FR-7.3, action `autoAssignRooms`, `{ date }`): the day's confirmed arrivals with no room, longest stays first, each get the first free room of their type for the whole stay with no hold of any kind (out of service included), ordered inspected → clean → pick-up → dirty, then room number. The rooms are locked and checked again before each insert; the result lists what couldn't be placed. Matching room features waits until reservations record preferences.
- Lock order is reservation → inventory → room for modifications, room → inventory for blocks. A rare deadlock between the two is retried by `action()`.
- UI: a room sheet on the reservation page (assign, change from a night, remove) and `/dashboard/[slug]/room-blocks` (`room.block`). The tape chart (Units 2.5 and 2.6) will be the main place for both.

*As built (Unit 2.5), tape chart (read):*
- **Query:** `getTapeChart(ctx, start, days)` (`features/reservations/queries.ts`) runs three queries in one tenant transaction, each a range overlap (`&&`) on a gist index:
  - rooms by active type (`sort`, then code, then room number);
  - active holds overlapping the window plus one night either side, with reservation and guest;
  - `confirmed`/`checked_in` reservations overlapping the window.

  The pure layout in `features/reservations/tape.ts` (also used by the client) clips holds to the window and marks bars that continue past an edge. Each stay's nights with no hold become its type's unassigned bars, packed first-fit into as few lanes as needed. Reading holds one night past each edge tells an unassigned stretch whether it really continues. Out-of-service blocks come back as flags on the room, not bars, because they can sit under a stay.
- **Performance:** `tape.pg.test.ts` is the perf check. It seeds 200 rooms in 10 types, fully booked for six weeks (about 2,400 stays with move history, 100 unassigned stays, plus blocks), then requires the median of five 31-night reads to stay under 300 ms. Run it with `TEST_PG_URL=… npx vitest run --project pg src/features/reservations/tape.pg.test.ts`; it prints the timings. It measured a median of 14 ms on local Postgres 16.
- **UI:** `/dashboard/[slug]/tape-chart?start=&days=7|14|31&view=list`, for anyone with `reservation.read`. Window controls are links, so a view can be bookmarked.
  - **Bars:** a bar runs from the middle of the arrival night to the middle of the departure day.
  - **Rendering:** the grid "virtualizes" with `content-visibility: auto` on each row instead of windowing. Offscreen rows skip layout and paint, but stay in the DOM, so keyboard focus and find-in-page keep working. Each row is only a header and its bars; night columns are a CSS background (`tape-track`), not cells.
  - **Keyboard:** the chart has one tab stop. Arrow keys move between bars; Home/End go to the first/last bar of a row, and with Ctrl of the whole chart. Enter opens a popover with details and a link to the reservation.
  - **List view:** a `table` alternative for screen-reader users (PRD accessibility).
  - Unit 2.6 adds drag interactions on the same bars.

*As built (Unit 2.6), tape chart interactions:*
- **No new server code.** The chart calls the existing actions: `assignRoom`/`unassignRoom` for moves, `modifyReservation` after `previewModification` for date changes, and `autoAssignRooms`. The server stays the judge of conflicts (room lock + `room_assignment_no_overlap`). The chart's own checks only refuse the obvious drops early: a room held on those nights in the window, or another room type.
  - `TapeStay` now carries what a modify sends back unchanged: `version`, `roomTypeId`, `ratePlanId`, `guarantee` and `specialRequests`.
- **Moves** (`room.assign`):
  - **Drag:** a bar dragged up or down onto another room of its type moves the stay from its first night still to come. That is `moveStart()`: the piece's first night, never before the business date; past nights keep their room. Dropping it on the type's No room lane unassigns from that night.
  - **Keyboard:** Alt+Up/Down does the same.
  - **Feedback:** the change shows at once (`applyMove()`). It is kept as `{ base: chart, change }` until the refreshed `chart` prop arrives, so it doesn't flicker back. On an error it reverts, and the reason shows in a `role=alert` line.
- **Date changes** (`reservation.modify`, confirmed stays only):
  - **Drag:** the 8px end handles change departure or arrival, in whole nights. The bar previews the new length (`applyResize()`).
  - **Keyboard:** Alt+Left/Right changes departure; add Shift for arrival.
  - **Re-quote:** a side sheet prices the new dates through `previewModification` (nights before and after, via the shared `PriceChange` table), and saves with the chart's `version`. Cancelling restores the bar. Added nights keep the room only when free (`followStay`, Unit 2.4).
- **Auto-assign:** a button runs `autoAssignRooms` for the window's first day, or the business date if that is later. The result, including the stays it couldn't place, goes in the status line.
- **Pointer details:**
  - A press becomes a drag after 5px, so a click still opens the details.
  - Moves are axis-locked, since nights don't change. The bar's transform is written to the DOM directly; React re-renders only when the target row or the night count changes. The latest drag state is kept in a ref for the handlers.
  - The chart auto-scrolls when a bar is held near its top or bottom edge. Escape cancels a drag.
  - The source row turns off `content-visibility` while dragging, because paint containment would clip the bar.
  - Movable bars are `touch-none`; on tablets, scroll from empty cells.
- **E2E:** `tests/e2e/TapeChart.e2e.ts` uses `@clerk/testing` ticket sign-in and seeds its own property through `DATABASE_URL`. It drags an unassigned stay onto a room, reloads, and checks the hold. It runs only when `E2E_CLERK_USER_EMAIL`, `E2E_CLERK_USER_ID` and `E2E_CLERK_ORG_ID` name a test user and organization in the Clerk development instance; otherwise it skips.

*As built (Unit 2.7), front desk:*
- **Split of work.** `reservations/service/stay.ts` owns the stay: `checkInStay`, `checkOutStay` and `changeDeparture` change status, nights, inventory and room holds, like the other reservation services (rule 7). `features/frontdesk` wraps check-in and check-out with what the desk records: the `registration` row, passport and visa on the guest, the folio guard and the room's housekeeping status. It reaches the other features through their `index.ts` (`checkInStay`, `checkOutStay`, `createReservation`, `reservationBalance`, `markRoomDirty`).
- **Schema.** `registration (org, prop, reservation_id unique, guest_ids uuid[], purpose_of_visit, arrived_from, next_destination, signed_at, id_scan_keys text[] ≤ 4, created_by)`. It has RLS and grants SELECT, INSERT and UPDATE, with no DELETE: it is the police-reporting trail of a stay. `reservation` gained `checked_in_at` and `checked_out_at`, with CHECKs tying them to the status.
- **Completing a registration later** (`frontdesk.update_registration`, `frontdesk.checkin`). For a stay checked in or out, the panel on the reservation page opens a side sheet: purpose, arrived from and next destination are replaced, the card can be marked signed (its `signed_at` is when that was saved; a recorded signature is never removed), and ID scans are added to those on file (own keys only, at most 4 in all). The audit entry keeps the fields before and after, with scans by count. Passport and visa stay on the guest profile.
- **Check-in** (`frontdesk.checkin`):
  - Only a confirmed reservation arriving on the business date. A later arrival is changed first; a passed one is a no-show.
  - The guest needs a room on the first night: the one assigned, or `roomId`, which is assigned for the whole stay through `assignRoom`.
  - **Room not ready.** The room must be clean or inspected and not out of service that night. Otherwise a reason (`roomNotReady`) is needed from someone with **`hk.update_status`**; the PRD has no dedicated permission, and those are the people who may declare a room ready. The audit records the room status and the reason.
  - **Passport and visa** are written to the guest profile and need `guest.pii.read`. The audit names the fields (`piiFields`), never the values. Nationality and other guest details are changed on the guest profile.
  - **Deposits** at check-in arrive with payments (P4).
- **Walk-in** (`frontdesk.checkin` + `reservation.create`):
  - `createReservation` from the business date (source `walk_in`, guarantee `none`, the plan's price, no rate override), then check-in, in one transaction. A refused check-in rolls the booking back.
  - The UI is the booking page with the arrival fixed (`/walk-in`). Its room list comes from `lookupWalkInRooms`, which needs `room.assign`.
- **Check-out** (`frontdesk.checkout`):
  - **Balance.** The guest must owe nothing; leaving a balance needs `settleWithBalance` plus `folio.settle_with_balance`. `reservationBalance()` returns 0 until postings arrive (Unit 4.2), so check-out isn't blocked yet. Invoices are issued from Unit 4.x.
  - **Early check-out.** Before the departure day, the stay ends on the business date: later nights return to inventory and their unposted prices and holds go. A guest leaving on the arrival day keeps (and pays) the first night, since `departure > arrival`.
  - **Housekeeping.** The room of the last night becomes `dirty` (`markRoomDirty`). The status log and departure task come with Units 3.1–3.2.
- **Change departure** (`reservation.modify`, guests in the house):
  - From tomorrow on; leaving today is a check-out.
  - **Earlier** releases nights as above.
  - **Later** sells the extra nights at the plan's quote for them. Only stop-sell and a missing price refuse it, not length-of-stay or arrival/departure restrictions, because the stay has begun. The guest keeps their room, so a room held by someone else on those nights is a `ROOM_CONFLICT`.
  - **Review first.** `previewDeparture` (a read, not an `action()`, like `previewModification`) runs the same checks without writing. It returns each extra night at the plan's price, or `null` where the plan has none, beside the **current rate**: the price of the stay's last night. It also returns the total both ways. The sheet saves only after a review and flags a plan price that differs from the current rate.
  - **Keeping the current rate.** `keepRate: { reason }` sells every extra night at the current rate. It needs `reservation.override_rate`, as other rate overrides do. It also covers nights the plan has no price for, but not stop-sell. The plan's price stays as `quoted_minor` (where there is none, the price charged does), and the reason goes on `reservation.rate_override_reason` and in the audit entry with `keptRate`.
- **ID scans and storage** (`server/storage.ts`):
  - **Bucket.** One private S3-compatible bucket (`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`; all optional, and uploads are switched off without them). It needs CORS allowing PUT from the app's origin.
  - **Keys** are `org/{orgId}/property/{propertyId}/id_scan/{uuid}.{ext}`. `isOwnKey` checks client-supplied keys against the tenant's prefix.
  - **Upload.** `requestIdScanUpload` (`frontdesk.checkin`) signs a 5-minute PUT bound to the file's type and size: JPEG/PNG/WebP/PDF, 10 MB max.
  - **Download.** `openIdScan` (`guest.pii.read`) audits `frontdesk.id_scan_viewed` and returns a 1-minute GET link.
- **Registration card** (`/reservations/[id]/registration`):
  - An A4 print page, with AD dates and BS alongside. The app chrome is `print:hidden`.
  - PII numbers are not printed (they would need an audited reveal on every render): the card has ruled blanks the guest fills in.

*As built (Unit 2.8), front-desk dashboard:*
- **Page.** The property home `/[propertySlug]` is the front desk's day, for staff with `reservation.read`; others see only the title. The business date stays in the layout header.
- **Query.** `getFrontDeskBoard` (`features/frontdesk/queries.ts`) runs four reads bounded by the business date: the stays, their live room holds, the property's active rooms, and tonight's blocks.
  - **Arrivals** are today's confirmed or checked-in arrivals.
  - **Departures** are guests still in whose departure is today or earlier (overdue until the night audit), plus those who checked out today, kept so the list shows the day's work done.
  - **In house** is checked-in guests staying tonight.
  - **Each stay's room** is the hold on the night that matters: tonight, or the last night for a departure.
- **Room counts** are housekeeping status × occupancy. A room is occupied while a checked-in guest holds it tonight, or is due out of it and hasn't left. Out-of-order rooms are left out of the grid and counted separately; out-of-service rooms stay in it.
- **Quick actions.** The board opens the same check-in and check-out sheets as the reservation page, so it adds no new mutation.
  - **Check-in** loads the rooms of the stay's type through `lookupStayRooms`: read-only, needs `frontdesk.checkin`; the check-in action checks the room again.
  - **"Assign N rooms"** is `autoAssignRooms` for the business date (`room.assign`).
- **E2E.** `tests/e2e/FrontDesk.e2e.ts` runs book → assign → check-in → early check-out. Like the tape-chart E2E, it needs a Clerk test user (`E2E_CLERK_*`) and is skipped without one.

*As built (Unit 3.1), room status and the housekeeping board:*
- **Status machine** (`HK_TRANSITIONS`, `features/inventory/model.ts`):
  - dirty → pick-up or clean;
  - pick-up → clean or dirty;
  - clean → inspected or dirty;
  - inspected → dirty.

  Inspection always follows cleaning.
- **Changing a status.** `room.set_hk_status` (`hk.update_status`) sends the status the user saw. It locks the room and refuses with CONFLICT `{hkStatus: [now]}` if the room has moved on, so two people working the same room can't overwrite each other.
- **Attendants.** Their `hk.update_status` is own-records-only: they can never inspect, and until tasks give them rooms (Unit 3.2) they can't change any. The board page needs `hk.read` for every room, so attendants don't see it.
- **The log.** `room_status_log (org, prop, room_id, field, from, to, by, source, at)` has RLS and grants SELECT and INSERT only (append-only), with a CHECK that `from <> to`.
  - `field` is an enum with one value, `hk_status`. Service status is date-ranged in room blocks (`room_assignment`, Unit 2.4), which have their own audit, and the `room.service_status` column stays unused.
  - Check-out logs its dirty room with `source = 'check_out'`, whatever the room's previous status, because a room is dirty once its guest has gone.
- **Board.** `getRoomStatusBoard` (`features/housekeeping/queries.ts`) runs three reads: active rooms, tonight's blocks, and the holds of guests in the house or arriving today.
  - **Out of order outranks the cleaning status on screen.** A room out of order tonight shows an "Out of order" badge (danger tone), with its housekeeping status beside it in grey, because that status still says whether it's ready once the block ends. It counts under the status filter's "Out of order" option and not under clean, inspected or dirty. Out of service adds only a grey tag, since the room is still sold. Display only: the status, its moves and the data are unchanged.
  - **Occupancy** is vacant, occupied, or due out. Due out means the guest's departure is today or earlier and they haven't left; it wins over occupied.
  - **Arrival** flags a confirmed arrival of today holding the room tonight.
  - **Filters** (floor, status, occupancy or arrivals) run in the browser over the property's rooms. Filtering by attendant needs tasks (Unit 3.2).
- **Blocks.** The out-of-order and out-of-service UI is Unit 2.4's `/room-blocks`. The board links each unblocked room to it with `?room=<id>`, which opens the new-block sheet on that room.

*As built (Unit 3.2), housekeeping tasks:*
- **Schema.** `hk_task` is as in §6.3, plus `issue` and `issue_at` (what the attendant reported, 3–500 characters) and `created_at`/`updated_at`.
  - CHECKs: a started or finished status has `started_at`; done or inspected has `finished_at`; `issue` and `issue_at` come together.
  - RLS grants SELECT, INSERT and UPDATE: tasks are skipped, never deleted.
  - Statuses used are pending, in_progress, done and skipped. `inspected` and the `turndown` type are kept for later; an inspection is its own task type.
- **Generation** (`hk_task.generate`, `hk.assign`, business date only) reads room holds:
  - a **departure** for each room whose guest leaves today, still in or already out (the hold on the last night);
  - a **stayover** for each room with a guest in the house since before today and staying on;
  - an **inspection** for each room a confirmed arrival of today holds.

  It inserts with `ON CONFLICT DO NOTHING` on `unique(room_id, business_date, type)`, so running it twice adds nothing. Night audit (Unit 5.x) will call it when it opens a day; until then the supervisor's page has a button. **Check-out** inserts the room's departure task the same way (FR-8.4).
- **Assignment** (`hk.assign`). Tasks go only to members with a housekeeping role (`hk_attendant`, `hk_supervisor`).
  - `hk_task.assign` sets or clears the assignee of open tasks of today.
  - `hk_task.auto_split` reassigns today's cleaning tasks not yet started among the chosen people. It walks them in floor and room order and cuts the walk into runs of about equal weight (a departure counts 2, a stayover 1; `splitByWeight` in `model.ts`, pure). Inspections stay with whoever was given them.
  - `hk_task.skip` closes an open task with a reason in `notes`.
- **Work** (`hk.update_status`). Attendants (own-records-only) may act only on tasks assigned to them, and only today's.
  - **Start:** pending → in_progress.
  - **Done** works from pending too, so it is one tap. A cleaning task moves a dirty or pick-up room to clean through `moveRoomStatus` (inventory: same machine, logged with `source = 'hk_task'`). A departure is refused while its guest is still checked in.
  - **Inspection done** moves a clean room to inspected; attendants can't finish one.
  - **Issue** records `issue` and, the first time, opens a maintenance ticket (Unit 3.3).
  - On the board, `room.set_hk_status` stays closed to attendants: they move rooms by finishing their tasks.
  - **The board closes moot tasks.** A supervisor's board move to **clean** closes the room's open departure clean and stayover service for today. A move to **inspected** closes those and its inspection. This runs in the same transaction (`closeTasksOnBoard`, exported by `@/features/housekeeping` and called by the inventory action), so the task list agrees with the board. Each closed task gets `finished_on_board = true`, `finished_by` and an `hk_task.done` audit entry with `onBoard`. The lists show it as "Done on the Room board".
    - A departure clean stays open while its guest is still checked in. Check-out dirties the room again, and that task is the one that counts.
    - A move to dirty or pick-up reopens nothing.
    - `finished_by` is also set when a task is worked (migration `0111`).
- **Screens.**
  - `/housekeeping/my-tasks` (`hk.read` + `hk.update_status`) shows the user's own tasks of the business date, mobile first. For attendants, assignment is the "own" in hk.read.
  - `/housekeeping/tasks` (`hk.assign`) is the supervisor's page.
  - The board gained an attendant filter: the assignee of each room's cleaning task today.
  - *Deviation:* the plan's `/hk/my-tasks` is `/housekeeping/my-tasks`, next to the board.

*As built (Unit 3.3), maintenance tickets:*
- **Schema.** `maintenance_ticket` is as in §6.3, plus `hk_task_id` (unique: the task whose reported issue opened it), `created_by`, `resolved_at`, `closed_at`, `created_at` and `updated_at`.
  - Composite FKs to room, to the block (`room_assignment`, which gained `unique(org_id, property_id, id)`) and to `hk_task` (same).
  - CHECKs: a room or an asset; a block only with a room; a title of 3–120 characters; resolved has `resolved_at`; closed ⇔ `closed_at`.
  - RLS grants SELECT, INSERT and UPDATE: tickets are closed, never deleted.
- **Flow** (`TICKET_TRANSITIONS` in `model.ts`): open → in_progress → resolved → closed. In progress can go back to open, a resolved ticket can be reopened to in progress if the fix didn't hold, and anything not closed can be closed outright. Closed is final, and a closed ticket can't be edited. Moves are made from the status the user saw (CONFLICT `status:[current]` otherwise).
- **Permissions.**
  - `maintenance.create` reports a ticket: everyone but accounts/POS (PRD §3).
  - `maintenance.manage` (OA, GM, HKS) edits it, moves it, assigns it to a member of the property, and takes its room out of order.
- **Out of order** goes through the room-block service of Unit 2.4 (`createBlock`/`removeBlock`, now exported by `@/features/reservations`). It needs `maintenance.manage` and `room.block`, and is done when reporting or later on an open ticket (`maintenance.block_room`). The block's reason is "Maintenance: <title>"; inventory and oversell checks are the block's own. **Resolving or closing** a ticket ends its block from the business date on (nights already past stay), and the result says so (`blockReleased`).
- **Blocks without a ticket.** An out-of-order block made on the Room board or the Room blocks page is a plain block (Unit 2.4). Two paths connect it to maintenance; neither changes the block rules:
  - **Both in one step.** The Room blocks sheet offers "Also open a maintenance ticket" for out of order, ticked by default, to users with `maintenance.create`. `maintenance.report_out_of_order` (`maintenance.create`, plus `room.block` checked in the service) creates the block as the page does, with the user's reason. It then creates a ticket in the same transaction: its title is the reason's first line, its description is the whole reason when that's longer, and it owns the block (`block_assignment_id`).
  - **A ticket for an existing block.** The Maintenance page lists running out-of-order blocks with no ticket (`getUntrackedBlocks`). `maintenance.ticket_for_block` (`maintenance.create`) opens a ticket that takes the block over: no new block and no inventory change, so it doesn't need `room.block`. It's refused (`CONFLICT`) when the block has ended or already has a ticket. Out of service never gets one, because it isn't a repair.
  - **Taken over** means the block behaves exactly as if the ticket had made it: resolving or closing the ticket ends it.
  - **Removing the block** on the Room blocks page leaves its ticket open. `TicketView.blockEnded` makes the ticket say "Room back in service", because a room back on sale doesn't mean the repair is done.
- **From housekeeping.** An attendant's first reported issue on a task opens a ticket for its room (`ticketFromIssue`, `ON CONFLICT (hk_task_id) DO NOTHING`); reporting again only updates the task's note.
- **Screen** `/maintenance` (either permission). A board of open, in-progress and resolved columns (kanban-lite: moved with buttons, not dragged), or a list that can include the last 50 closed. Reporting and editing are in the side sheet.

*As built (Unit 4.1), charge codes, taxes and the chart of accounts:*
- **Schema** (`features/accounting/schema.ts`, migrations `0036`/`0037`):
  - `account`, `charge_code`, `tax_code` and `tax_rule` as in §6.3, with RLS. Accounts, charge codes and tax codes have no DELETE grant (deactivated or ended); tax rules do, since they are configuration.
  - Added `system_key` on `account` (`guest_ledger`, `city_ledger`, `advance_deposits`, `cash`, `bank`, `card_clearing`, `wallet_clearing`, `rounding`) and on `charge_code` (`room`). Each is unique per property, and a row with one can't be switched off: payments and night audit find their accounts and the room charge code by role, not by code.
  - `tax_code` rows are **versions** of a code over `[valid_from, valid_to)` (null = open-ended): `EXCLUDE USING gist (property_id =, code =, daterange &&)`, so `unique(prop, code)` from §6.3 does not exist. CHECKs: a percent tax has `rate_bps` 1–10000 and no amount, a fixed one an amount > 0 and no rate; `compound_order` 1–9.
  - `tax_rule` links a charge code to a tax code **version**, with an optional slab of the price per night `[slab_min, slab_max)`: `EXCLUDE (charge_code_id =, tax_code_id =, int8range &&)`. A charge code carries a tax by linking every version of its code, so a reversal of an old charge still finds the rate of its date.
  - `tax_code.inclusive` means "always in the price": that tax is split out even on a charge whose plan adds taxes.
- **`computeTaxes(charge, chargeTaxes)`** (`utils/tax.ts`, pure, so client forms can preview taxes with the same arithmetic). The caller loads the charge code's taxes (`chargeTaxesIn(tx, scope, {id} | {systemKey: 'room'})`); the engine picks the versions valid on the business date and the slabs that match.
  - Percent taxes are charged on the net plus every lower `compound_order` (equal orders share a base). Fixed taxes are per night, or **per person per night**.
  - Each line is rounded half away from zero (`percentOf`). A negative amount (a reversal) gives exactly the negated lines, and falls in the same slab.
  - Slabs compare the charge's absolute amount with `slab × nights`, so no division decides a slab.
  - **Inclusive back-calculation**: each tax as an exact rational function of the net, solved for the net. Lines are taken at a net next to the exact solution (±2 paisa) whose rounded inclusive lines add back to the amount exactly. When none does (about 1 amount in 5 under 10 % + 13 %, because net + taxes moves in steps of ~1.24 paisa), the net absorbs at most 2 paisa. Every line stays `round(rate × its stated base)`, and **net + inclusive lines = amount** always (`netOf()`).
  - `TaxLine` gained `taxCodeId` and `inclusive`.
- **Seeding** (`seedAccounting`, template in `template.ts`):
  - What it creates: 21 accounts (cash, bank, card and wallet clearing, guest and city ledger, advance deposits, VAT and service charge payable, equity, room/food/beverage/laundry/other revenue, bank charges, rounding, and since Unit 11.3 bad debts 5200 and commissions 5300, plain expense accounts for write-offs); charge codes ROOM (`system_key = room`), FOOD, BEV, MINIBAR and LAUNDRY with SC + VAT, and MISC with VAT only; and SC 10 % (order 1) and VAT 13 % (order 2), open-ended.
  - `createProperty` calls it in the same transaction. It seeds only a property with no accounts.
  - Properties created before Unit 4.1 get it from "Add the standard setup" (`accounting.seed_defaults`) on the settings page. Until then their quotes have no taxes.
- **Quotes**: `availabilityIn` loads the room charge code's taxes once and passes them to `quote()`. Reservation night amounts stay pre-tax; night audit (Unit 4.10) posts the tax lines.
- **Settings** (`/settings/accounting`): `accounting.read` to see, `accounting.manage` (GM, accountant, org admin) to edit. Actions:
  - `account.create`/`update`: code and type fixed once created. Switching an account off is refused while it has a role, or while an active charge code or a tax version not yet ended posts to it.
  - `charge_code.create`/`update`: a revenue account; taxes replaced as a whole. The UI offers one slab per tax and per charge code; the service and schema allow several.
  - `tax_code.create`/`update`: a new tax starts open-ended; name and account change on every version. It must owe to a liability account.
  - `tax_code.change_rate`: from the business date on, end the version in force and start a new one carrying the same charge codes and slabs, or `end` the tax. It refuses a date in the past, one on or before the current version's start, or ending a tax already ended.
  - Categories offered are room, food and beverage, and other services. `room` is only the seeded ROOM code's; the `service_charge`, `tax` and `payment` categories from §6.3 stay in the enum for later units.

*As built (Unit 4.2), folios and append-only postings:*
- **Schema** (`features/folio/schema.ts`, migrations `0038`/`0039`):
  - `folio_posting` as in §6.3, plus `tax_inclusive` (the price was entered with taxes in it) and a `cancellation` value in `posting_source`. `amount_minor` is signed (+ owed, − credit). A charge is one `charge` row holding its **net** amount, and one `tax` row per tax with `parent_posting_id` → the charge. Balance = Σ `amount_minor`, never stored.
  - Constraints: `unique(reverses_posting_id)` (reverse once); a partial unique index on `(source, source_ref)` for `night_audit`, `payment` and `cancellation` charge rows (one posting per event); CHECKs that a tax row has a tax code and a parent, a charge or tax row has a charge code, a reversal has a reason of ≥ 3 characters.
  - `folio` gained `unique(org, prop, id)` as the composite FK target.
  - **Append-only:** `stayflo_app` has `SELECT, INSERT` and `UPDATE (journal_entry_id)` only. A `BEFORE UPDATE OR DELETE` trigger refuses every DELETE and every UPDATE except setting a null `journal_entry_id` once with nothing else changed (`55000`), for all roles including the owner.
  - **Business date:** a `BEFORE INSERT` trigger (`SECURITY DEFINER`) refuses a row whose `business_date` isn't the property's `current_business_date` (`23514`).
  - `charge_code.system_key` became text with a CHECK (`room`, `cancellation_fee`) instead of an enum, so a role can be added and used in one migration. The template gained `CXL` "Cancellation fee" (VAT only, other revenue); `0039` adds it to properties seeded in Unit 4.1.
- **Ledger service** (`features/folio/service/ledger.ts`):
  - `postCharge` (`folio.post`): quantity × unit price by charge code on an open folio; taxes through `chargeTaxesIn` + `computeTaxes` with the reservation's guest count (1 for a house account). Inclusive prices post the net and back-calculated lines.
  - `reversePosting` (`folio.reverse`): a charge (or adjustment) and its tax lines as negated copies (quantity negated, unit price kept) on **today's** business date, each pointing at its original, with the reason. Refused for a reversal, a lone tax line, a closed folio, or a second time.
  - `addWindow` (`folio.post`): windows 2–9 on a reservation, payee guest/company with an optional 9-digit PAN. Routing and transfers stay with Unit 4.3.
  - `createHouseAccount` (`folio.post`): a folio with no reservation (window 1). Page `/house-accounts` and `/house-accounts/[folioId]`, behind `folio.read`.
  - `reservationBalance` is now real (Σ over every window); the 2.7 check-out guard uses it unchanged. The check-out sheet shows the refused balance and, with `folio.settle_with_balance`, offers "check out with the balance outstanding".
- **Cancellation fee**: the `reservation.cancelled` job posts `feeMinor` to window 1 by the `cancellation_fee` charge code (source `cancellation`, ref `reservation:<id>`), as tax-inclusive when the rate plan is. It skips a zero fee, a property without the code, and an already-posted fee. Posted on the property's business date when the job runs.
- **UI**: `FolioPanel` on the reservation page (below the reservation view) and the house-account page: window tabs, the ledger table, side sheets to post, reverse and add a window. The reservation view's placeholder folio section is gone.

*As built (Unit 4.3), split folios, routing and transfers:*
- **Schema** (migrations `0040`/`0041`):
  - `routing_rule` as in §6.3, but with `valid_from`/`valid_to` date columns (null = open-ended, `valid_to` exclusive) instead of a stored `daterange`. `match_category` is text with a CHECK instead of the `charge_category` enum, because an enum-to-text cast isn't immutable and the overlap constraint needs one.
  - `EXCLUDE USING gist (reservation_id =, coalesce(code, 'category:' || category, '*') =, daterange &&)`: two rules with the same match never cover the same day, so the most specific rule for a charge is always one rule. Rules are configuration: `SELECT, INSERT, DELETE`, no UPDATE.
  - The target is a composite FK to `folio (org, prop, reservation_id, id)` (new unique), so a rule only routes to a window of its own reservation.
  - `folio_posting` gained `transfer_id` (groups both sides of one transfer) and `moves_posting_id` (on a line moved **out**: the line it moves off; unique, so a line moves once). A CHECK ties `transfer_id` to `source = 'transfer'`.
- **Routing** (`service/routing.ts`, `routeCharge`): applies only to charges aimed at a reservation's **window 1**; a charge posted to another window on purpose stays there. Precedence: charge code, then category, then all charges, among rules in force on the business date whose window is open. Applied by `postCharge` and the cancellation-fee job; night audit (4.10) will call it for room nights. `postCharge` returns where the charge landed.
- **Transfers** (`transferPostings`, `folio.transfer`): moves charges, each with its tax lines, to another open folio of the **same property** (a window of this reservation, another reservation by confirmation number and window, or a house account by id). **Deviation from the plan's `kind transfer`:** each moved line is a negated copy on its folio (`moves_posting_id` set) and a copy on the target, both keeping the line's kind (`charge`/`tax`) with `source = 'transfer'` and `source_ref` = the moved line. Revenue and tax sums count each charge once (original − out + in), and the receiving window's invoice (4.5) has real tax lines. `posting_kind 'transfer'` is the city ledger's (Unit 11.3, §7.8): one posting of −balance, `source = 'city_ledger'`, `source_ref` = the `ar_item`.
  - Refused: tax lines on their own, reversals, out-lines, charges already moved or reversed, the folio a charge is already on, a closed folio, any folio or posting of another property.
  - Reversal after a move: the moved original and its out-line can't be reversed; the copy on the target can, like any charge.
- **UI**: in `FolioPanel`, ticked charges move through a side sheet; moved lines name the other side; a routing section lists the reservation's rules (add in a sheet, remove in place) behind `folio.routing`. Below `sm` the reverse column hides too. Editing a window's payee stays out of scope.

*As built (Unit 4.4), manual payments and refunds:*
- **Schema** (migrations `0042`/`0043`): `payment` as in §6.3, plus:
  - `kind payment/refund`, and `refunds_payment_id` (a refund tied to one payment; null for a refund of credit).
  - `reason` (refunds only, ≥ 3 characters, CHECK), `card_last4` (4 digits, CHECK), `business_date`, `created_by`.
  - `amount_minor` is always positive and in the property currency; the posting carries the sign (payment −, refund +). `fx_rate` is `numeric(18,6)`: property currency per one unit of `original_currency`. A CHECK requires all three FX columns together, a different currency and a positive rate, or none.
  - Append-only like the postings: `SELECT, INSERT` for the app role, and the shared `stayflo_reject_mutation` trigger. In the isolation tests.
- **Service** (`service/payments.ts`): each call writes one posting (`source = 'payment'`, `source_ref` = the payment id, so the existing `(source, source_ref)` unique makes it one posting per payment) and one `payment` row.
  - **Payments** (`payment.collect`): a card terminal needs the last 4, a bank transfer its reference. Only cash may be in another currency; then the rate is required and the folio is credited `convertAt` (new in `utils/money.ts`, integer maths, half away from zero).
  - **Refunds** (`payment.refund`: GM and accountant; blocked while impersonating): always in the property currency with a reason. Against a payment: on the same folio, at most what hasn't been refunded of it. Without one: at most the folio's credit. Both lock the folio first.
  - Payment and refund lines can't be reversed or moved: refunds are their correction.
- **Scope:** methods `khalti`/`fonepay` and `payment_intent_id` exist for 4.5/4.6; the form offers cash, card terminal, bank and other. Gateway refunds are 4.5.
- **UI**: "Take payment" and "Refund credit" in the folio header; payment lines name the method, card, reference, FX and what has been refunded, with a Refund button. Postings stay in posting order (no separate payments table): a payments list is the folio filtered by kind, and the invoice (4.5) lists them separately.
- `postCharge` now turns a price with too many decimals into a field error instead of a server error (found while testing amounts).

*As built (Unit 4.5), payment gateways and Khalti:*
- **Feature** `features/payments` (depends on folio, never the reverse). Migrations `0044`/`0045`.
  - `payment_gateway` (per property and provider: `enabled`, `test_mode`) and `property_secret` (`name` like `khalti.secret_key`, `ciphertext`, `key_version`): configuration, upserted (`SELECT, INSERT, UPDATE`, plus `DELETE` on secrets).
  - `payment_intent` as in §6.3, but without `idempotency_key` (the action's idempotency key covers retries), and with `test_mode` (an intent is always looked up in the mode it was made in), `payment_url`, `transaction_id`, `failure`, `payment_id` (unique; set exactly when `succeeded`/`refunded`, CHECK), timestamps. `SELECT, INSERT, UPDATE`, never deleted.
  - `payment.payment_intent_id` is unique and its FK to `payment_intent` is declared in the custom migration, because the folio schema can't import the payments feature.
- **Encryption** (`src/server/secrets.ts`): AES-256-GCM, a random 12-byte IV per value, stored as base64(iv ‖ ciphertext ‖ tag). The property id and secret name are additional authenticated data, so a value copied to another property or name doesn't decrypt. Keys come from `ENCRYPTION_KEY` (base64 of 32 bytes), `ENCRYPTION_KEY_VERSION` and, while rotating, `ENCRYPTION_KEY_PREVIOUS`, read by `src/libs/KeyringEnv.ts`, which both `Env.ts` and `WorkerEnv.ts` also validate (the app and the worker both decrypt). Re-encrypting old values after a rotation is a later job; until then they're read with the previous key. Without a key, gateways can't be set up and the settings page says so.
- **Providers** (`providers/`): `PaymentProvider { initiate, lookup, refund? }` with an injectable `fetch`, and a registry (`providerFor`). Khalti ePayment: sandbox `dev.khalti.com`, live `khalti.com`, `Authorization: Key …`, amounts in paisa written from the bigint (`JSON.rawJSON`, no float), minimum Rs 10, NPR only, 15 s timeout. Lookup statuses map to pending/succeeded/failed/expired/refunded. Failures are `ProviderError(unauthorized | rejected | unavailable)`, never including the key.
- **Flow** (`service/intents.ts`):
  - `createIntent` (`payment.collect`): the folio must be open; inserts the intent, asks Khalti for a link, stores `pidx`; a refused call rolls the whole thing back. The return URL is `/api/webhooks/khalti?o=<org>&i=<intent>` on `NEXT_PUBLIC_APP_URL`, or the request's origin when that isn't set.
  - `settleIntent` locks the intent row and, only while it is `pending`, asks Khalti's lookup. A completed payment of **exactly** the requested amount posts one ledger payment (method `khalti`, reference = Khalti's transaction id, actor `system`, today's business date) even if the window has closed since (the money arrived; it shows as credit). A different amount marks it `failed` (`amount_mismatch`) and posts nothing. Cancelled → failed, expired → expired, still waiting 30 min after the link lapsed → expired (`stale`). Each outcome writes a `system` audit row (`recordSystemAudit`, new).
  - Three paths call it: the **return route** (`GET /api/webhooks/khalti`; Khalti's ePayment has no server-to-server webhook, only the browser redirect) opens a tenant transaction for the org in the query and requires the `pidx` to match the stored one, then redirects the guest to the public `/payment/<status>` page. **Staff "Check status"** (`payment.collect`). The **poll job**: `payments.poll` (platform, every 2 minutes, `payments` queue) emits one `payments.verify` per pending intent (deduped per 2-minute bucket); a provider outage throws so BullMQ retries, a refused key doesn't.
  - Nothing in the callback is trusted: org, intent and pidx only say which intent to look up. A forged request can at most make us ask Khalti again. Concurrent settles serialize on the row lock (real-Postgres test: ten at once post once and call Khalti once).
  - `refundViaGateway` (`payment.refund`): only for a gateway payment on that folio; records the refund like a manual one (capped by what is left of the payment), then calls Khalti's refund last so a refusal rolls back the ledger rows. A whole refund marks the intent `refunded`.
- **UI**: settings page `/settings/payments` (`payment_provider.manage`): on/off, sandbox or live, write-only secret key. On folios: "Collect via Khalti" makes a link (copy, open, check status); the window lists its online payments; refunding a Khalti payment offers "Send back through Khalti". The QR of the link came in Unit 4.6.
- **Deviations**: no rate limiting on the return route yet (it only triggers a lookup); the gateway refund doesn't mark the intent `refunded` when partial refunds add up to the whole.

*As built (Unit 4.6), Fonepay dynamic QR:*
- **Adapter** (`providers/fonepay.ts`): Fonepay's merchant API for third-party dynamic QR (sandbox `dev-merchantapi.fonepay.com`, live `merchantapi.fonepay.com`). `initiate` asks for a QR bound to our PRN (the intent id without dashes) and amount and returns its EMV payload; `lookup` is the status check (`success`/`failed`/`pending`). Every request carries `dataValidation`, HMAC-SHA512 (hex) of its fields joined by commas, under the merchant's secret key; the tests pin it against vectors computed outside Node. No refund API, so Fonepay payments are refunded by hand (the gateway refund answers `no_refund`). Minimum Rs 1, NPR only; a QR is treated as payable for 15 minutes.
- **Provider contract** widened: `initiate` returns `paymentUrl` and/or `qrPayload` (new column `payment_intent.qr_payload`, migration `0046`); providers declare `reportsAmount`. Fonepay's status check doesn't report the amount, so the amount check relies on the QR fixing it: a `null` amount is accepted only from a provider that never reports one, and the posting always uses the intent's amount.
- **Credentials** are now one encrypted JSON set per provider (`property_secret.name` = `<provider>.credentials`; Fonepay: merchant code, API username, API password, secret key), saved or kept all together. This replaces 4.5's `khalti.secret_key` (unreleased, so no migration: re-enter a Khalti key saved during 4.5).
- **Notifications**: `GET|POST /api/webhooks/fonepay?o=<org>&p=<property>`, one URL per property (shown on the settings page to paste into Fonepay), because each property has its own merchant key. Fields come as query, form or JSON. The `DV` must verify, in constant time, as HMAC-SHA512 of `PRN,PID,PS,RC,UID,BC,INI,P_AMT,R_AMT` under that property's key (else 401); then the intent with that PRN is settled through `settleIntent`, i.e. the status check, under the row lock. A valid signature alone never posts money. Fonepay's exact notification field list must be confirmed against the merchant's integration documents before going live.
- **UI**: "Collect via Fonepay QR" on folios shows a large black-on-white QR (`src/components/qr/QrCode.tsx`, SVG from the `uqr` library) with live status: the sheet calls `checkPaymentIntent` every 5 seconds while the QR is up and closes with a notice when it's paid. Each check is an audited action, so a QR left open writes up to one audit row per 5 seconds (it stops a minute after the QR lapses). The Khalti link can be shown as a QR too. The settings page has a Fonepay card with the four credentials and the notification URL; `publicOrigin()` (`src/server/origin.ts`) builds both gateways' URLs.

*As built (Unit 4.7), the double-entry journal:*
- **Schema** (`features/accounting/schema.ts`, migrations `0047`/`0048`):
  - `journal_entry` (`business_date`, `source` enum `folio_postings`, `memo`, `reverses_entry_id` unique, `created_by`) and `journal_line` (`entry_id`, `account_id`, `debit_minor`, `credit_minor`, the one-side CHECK), composite FKs to the entry and the account. `source_id` from §6.3 is left out: an entry's postings point at it instead.
  - Append-only: `SELECT, INSERT` only, and the shared `stayflo_reject_mutation` trigger (`SF001`) on both. In the isolation tests.
  - **Balance at COMMIT:** `DEFERRABLE INITIALLY DEFERRED` constraint triggers on both tables (`stayflo_journal_balanced`, `SECURITY DEFINER`) refuse an entry with no lines or with Σdebit ≠ Σcredit (`23514`). An entry may be built over several statements.
  - `folio_posting.journal_entry_id` now has its composite FK to `journal_entry`, and a partial index on `(property_id, business_date) WHERE journal_entry_id IS NULL` for finding unjournaled postings. The 4.2 trigger already allows setting it once.
- **Mapping** (`features/accounting/journal.ts`, `buildJournal`, pure): every posting is two equal sides, the guest ledger by its signed amount and a counter account by the opposite. Counter accounts: a charge's revenue account, a tax version's liability, the payment method's account (cash → cash; card terminal → card clearing; bank and **other → bank**; Khalti and Fonepay → wallet clearing), and an adjustment without a charge code → rounding. Reversals and moved-out lines are negative, so their sides swap; a transfer between windows nets to nothing on revenue and tax. Lines are summed per account and side (gross: a day's debits and credits on an account stay visible). Kind `transfer` (a window billed to the city ledger, Unit 11.3) maps to the account with `system_key = city_ledger`: Dr city ledger, Cr guest ledger. Anything without an account is refused (`JournalMappingError` → CONFLICT `accounts: ['unmapped', …]`). House accounts and company windows are guest ledger until their balance moves to the city ledger (§7.8).
- **Service** (`service/journal.ts`): `journalizeBusinessDate(tx, scope, date, createdBy)` selects the day's postings with no entry `FOR UPDATE OF folio_posting`, writes one entry with its lines and marks each posting. Idempotent: a second run finds nothing; a run racing it waits on the row locks, then finds them journaled (real-Postgres test: four at once write one entry). A day with more postings after a run gets a second entry for them. Zero-amount postings ride along with the next real entry. `journalizeThrough` does every waiting day up to the business date.
- **Action** `journal.post` (`accounting.manage`): "Post to journal" until night audit (4.10) calls `journalizeBusinessDate` itself (4.10 adds it to the feature's `index.ts`; nothing outside uses it yet). Audited per entry.
- **Trial balance** (`getTrialBalance`, page `/accounting/trial-balance`, `accounting.read`): per account the net of its journal lines on or before the chosen business date, on its debit or credit side; equal totals; how many postings on or before it wait to be journaled and from when; the latest date journaled. The other FR-12.3 reports (revenue by charge code, tax summary, payments by method) stay with the reports unit.
- `formatMoney` gained `{ symbol: false }` for columns whose header names the currency.

*As built (Unit 4.8), invoices and credit notes:*
- **Schema** (`features/invoicing/schema.ts`, migrations `0049`/`0050`):
  - `invoice_sequence` as in §6.3. Issuing takes the number with an upsert: insert `next_no = 2` and hand out 1, or `next_no + 1` on conflict. The row lock lasts until COMMIT, so concurrent issues queue, and a rollback gives the number back. Grants are `SELECT, INSERT, UPDATE`; there is no DELETE.
  - `invoice`: §6.3 plus several additions.
    - New columns: `seller` (property name, VAT PAN and address at issue), `currency`, `lines` (printed lines), `reason` (credit notes), `issued_by`.
    - `totals` holds net, taxes by code, taxable, total, paid and balance as minor-unit strings.
    - Credit notes: `unique(ref_invoice_id)` allows one per invoice, and a CHECK ties the series to `ref_invoice_id` and the reason.
    - Buyer PAN is 9 digits.
  - **Immutable for every role.** The `stayflo_guard_invoice` trigger raises `SF001` on DELETE and on any UPDATE except three:
    - raising `print_count`;
    - setting `last_printed_at`;
    - setting `pdf_key` once.
    
    `stayflo_app` also has column-level `UPDATE` on those three only.
  - **New `invoice_posting`** (`posting_id` PK, append-only) records which postings each invoice or credit note covers. A posting is on at most one.
    - The next invoice of a window bills only what no invoice covers yet.
    - The ledger (`reversePosting`, `transferPostings`) refuses to reverse or move a posting that is on an invoice without a credit note (`CONFLICT`, reason `invoiced`).
  - All three tables are in the isolation tests.
- **Service** (`service/invoices.ts`):
  - `issueInvoice` locks the window (closed windows too) and bills its uninvoiced charges, taxes and adjustments.
    - A charge and its reversal, or a move-out pair, both uninvoiced cancel out and aren't printed.
    - Taxes are summed by code in compound order. VAT is the tax code `VAT`, and "taxable" is net plus every other tax.
    - Paid and balance come from the window at issue time.
    - Nothing to print → `CONFLICT nothing_to_invoice`.
    - The fiscal year comes from `fiscalYearOf(property calendar, business date)`. Numbers display as `2083/84-000001`, and credit notes as `CN-2083/84-000001`.
    - It emits `invoice.render_pdf`.
  - `issueCreditNote` cancels a **whole** invoice.
    - It reverses each billed charge that isn't reversed or moved, with its taxes, on today's business date (`reversePosting` with `{ creditNote: true }`).
    - It snapshots the negated lines and totals under the next credit-note number and links the reversals to the credit note.
    - Partial credit notes are not built; re-bill with a new invoice.
    - Requires `invoice.credit_note` (GM and accountant, PRD §3).
  - `recordPrint` increments `print_count` (audited as `invoice.print` / `invoice.download`). A PDF request before the PDF exists rolls back.
- **Check-out** (`frontdesk.checkOut`) issues one invoice per window with uninvoiced charges, after the balance check. Windows with nothing to bill are skipped. The result lists the numbers.
- **Document** (`features/invoicing/document.ts`, pure): one self-contained A4 HTML document (inline CSS, no scripts, no external assets). The print view and the PDF both use it. It shows:
  - seller and buyer PAN;
  - number and fiscal year;
  - AD and BS dates;
  - lines;
  - subtotal → service charge and other levies → taxable amount → VAT → total;
  - paid and balance due;
  - the amount in words in English and Nepali (`utils/amount-words.ts`: lakh and crore; हजार, लाख, करोड, अर्ब and खर्ब);
  - "Copy of original — print #n" from the second print on.
  
  Labels come from the `InvoiceDocument` locale namespace.
- **Print view:** route handler `/[locale]/dashboard/[propertySlug]/invoices/[invoiceId]/print` (`folio.read`, `no-store`). The Print button first counts the print (`invoice.print` action), then opens the view in a new tab with `?print=1`, which calls `print()` on load.
- **PDF:** `invoice.render_pdf` (tenant job, `exports` queue) prints the document with headless Chromium (`playwright-core`, ADR-013's worker). It stores the PDF at `org/{org}/property/{property}/invoice_pdf/{invoiceId}.pdf` and sets `pdf_key`.
  - Idempotent: an existing `pdf_key` is not rendered again. The job is skipped without storage.
  - The archived PDF is the original, in English. Printed copies come from the print view.
  - The worker now reads storage (`libs/StorageEnv.ts`, shared by `Env.ts` and `WorkerEnv.ts`) and `PDF_CHROMIUM_PATH`.
  - Its image needs Chromium (`npx playwright install chromium`) and a Devanagari system font (e.g. `fonts-noto-core`).
  - Download links are one-minute presigned GETs.
- **UI:** an Invoices section under the folio on the reservation and house-account pages. It has issue and credit-note side sheets, plus Print and PDF per row. The folio's reverse and move forms explain the `invoiced` refusal. Email delivery (FR-13.4, optional; the email channel arrives in Unit 10.3) and the CBMS sync (ADR-014, Unit 11.1) are not built.

*As built (Unit 4.9), night audit pre-checks:*
- **Schema** (`features/night-audit/schema.ts`, migrations `0051`/`0052`):
  - `night_audit_run` as in §6.3. It adds a composite FK to `business_day (property_id, business_date)`, and the one-per-day partial unique index covers `pending`, `running` and `succeeded`.
  - `night_audit_step` gains `org_id`/`property_id` for RLS, plus `error` and `started_at`. Steps are an enum, in §7.3 order: `no_shows`, `room_charges`, `journal`, `statistics`, `close_day`, `exports`.
  - Runs and steps get `SELECT, INSERT, UPDATE`. Unit 4.10 writes them.
  - **New `night_audit_ack`** records acknowledgements. PK `(property_id, business_date, check, item_id)`, with `check` one of `arrival`, `departure`, `house_folio`, `payment_intent`. It also holds `note`, `acknowledged_by` and `acknowledged_at`, and has an FK to the business day. It is append-only (`SELECT, INSERT` plus `stayflo_reject_mutation`).
  - All three tables are in the isolation tests.
- **Business day status machine:** the trigger `business_day_transition` allows only `open → auditing → closed` (`23514` otherwise). A closed day must have `closed_at`, and a day's date and property never change. `tenancy/service/businessDay.ts` adds:
  - `businessDayStatus`;
  - `advanceBusinessDay(tx, scope, date, to, userId)`, a conditional update that raises `CONFLICT` when the day isn't in the state before `to` (so two starts can't both win). Unit 4.10 calls it.
  - FR-14.4: a failed audit leaves the day `auditing` until a retry closes it. There is no way back to `open`.
- **Pre-checks** (`service/prechecks.ts`, `loadPrechecks(tx, scope, date)`), on the business date:
  - **arrivals:** `confirmed` reservations with arrival on or before the date;
  - **departures:** `checked_in` with departure on or before the date, with room and balance;
  - **house folios:** `open` house accounts with a non-zero balance;
  - **payment intents:** `created`/`pending`, with the folio's reservation for the link.
  
  Each item carries its acknowledgement (who and when). `outstanding()` counts items neither resolved nor acknowledged; Unit 4.10's start will require zero. Resolving happens where the item lives, and a resolved item simply drops off the list.
- **Action** `night_audit.acknowledge` (`night_audit.run`) takes `{ check, itemIds, note }`.
  - It is refused unless the day is `open`.
  - It is refused when an id isn't currently listed (`itemIds: ['stale']`).
  - A repeat acknowledgement does nothing.
  - It is audited.
- **Page** `/night-audit` (`night_audit.run`, linked from the property nav) shows:
  - the business date (AD · BS) and the day's state;
  - a status line with the outstanding count;
  - the four checks, each with a hint saying what acknowledging leaves to the audit, links to resolve, and Acknowledge or "Acknowledge all".

  The Start button and the run's progress come with Unit 4.10.

*As built (Unit 4.10), night audit run:*
- **Start** (`night_audit.start`, permission `night_audit.run`):
  - It is refused for a business date later than today's calendar date in the property's time zone (`CONFLICT`, `businessDate: ['future', today]`). Closing a day that hasn't begun would post its room charges early and push the hotel's date ahead of the calendar, which the append-only ledger can't undo: the only remedy is to wait. Closing today in the evening, after midnight, or catching up on past days is allowed. The Night Audit page hides Start and explains this, and says how many days to catch up when the date is behind. The header's date chip turns amber with "Ahead" while the business date is in the future. *(Added after the dates of one dev property ran ahead.)*
  - It is refused while any pre-check item is neither resolved nor acknowledged (`CONFLICT`, `prechecks: [n]`).
  - It moves the day `open → auditing` (`advanceBusinessDay`, so a second start loses), inserts the run (`pending`) and its six steps (`pending`), and emits `night_audit.step` for the first step.
  - The page confirms inline first, because closing the day can't be undone.
- **One job per step** (topic `night_audit.step` on the `night-audit` queue; `executeStep` in `service/run.ts`), rather than one job for the whole run, so each step commits on its own and the run resumes where it stopped.
  - The job locks the run. It skips a run that isn't `pending`/`running`, and a step that already succeeded, so redelivery does nothing.
  - It sets `stayflo.night_audit = 'on'` for its transaction (see the guard below). It marks the run `running` and the step `running` (with attempts + 1), then runs the step in a **savepoint**.
  - **On success**, the step's output (counts and minor-unit strings) is recorded and the next step is emitted. After step 6 the run is `succeeded`.
  - **On failure**, the savepoint rolls back the step's work. The step and run are recorded `failed` with the error, and the job itself succeeds, so BullMQ doesn't retry a business failure. Its attempts only cover a crashed worker.
  - The error kept is the database's or service's own message, without Drizzle's SQL wrapper.
- **Retry** (`night_audit.retry`) applies only to a `failed` run. It puts the failed step back to `pending` and the run to `pending`, and emits that step; the earlier steps stay done (FR-14.4). The day stays `auditing` throughout, so there is no second run for the date.
- **Context and audit:** steps run as the user who started the run, with a property context built from the property row on the run's business date. Their audit rows name that user. A scheduled run (Unit 4.11) will use `startedBy = 'system'` and system audit rows.
- **Steps** (`service/steps.ts`), each idempotent:
  1. **No-shows:** every `confirmed` reservation with arrival on or before the date becomes a no-show through `markNoShow`. That releases inventory from the date on and records the policy fee. The step then posts the fee itself with `postCancellationFee` on the audited day; the `reservation.cancelled` job later finds it "already posted".
  2. **Room charges:** each `checked_in` reservation's night on the date with `posted_posting_id` null is posted through the new `folio.postRoomNight`:
     - the room charge code (`system_key = 'room'`), plus its tax lines;
     - routing from window 1 applies;
     - description `Room · <number>`, source `night_audit`, `source_ref = night:<reservation>:<date>`.
     
     The night is then tied to the posting. Due-outs that were acknowledged have no night on the date, so they are not charged.
  3. **Journal:** `journalizeBusinessDate` for the date, now exported by `accounting`. All of a day's postings are on its date, so earlier days are already journaled.
  4. **Statistics:** writes `daily_stat`, created here rather than in Unit 4.11. Upserted, so a rerun rewrites it.
     - available = active rooms without an `out_of_order` block on the date;
     - sold and room revenue = the nights posted on the date (net of tax);
     - occupancy in bps, and ADR and RevPAR rounded half up;
     - arrivals = checked in or out with arrival on the date; departures = checked out with departure on the date; no-shows = no-show with arrival on the date.
  5. **Close the day, atomically:** the business day `auditing → closed`; `property.current_business_date` + 1; the next day inserted `open`; that day's housekeeping tasks via `generateTasks` (now exported by `housekeeping`).
  6. **Exports:** records `{ exports: 0 }` until Unit 4.11 queues the reports here (see below).
- **Postings paused while auditing** (migration `0054`): `stayflo_posting_business_date()` also refuses an insert on an `auditing` day unless the transaction set `stayflo.night_audit`, with `SF002`. That maps to `CONFLICT`, "Night audit is running: postings are paused until it closes the day". A closed day's postings were already refused, because the date moved on (`23514`).
  - A gateway payment or fee job that lands mid-audit fails and is retried by BullMQ with backoff.
  - If an audit stays failed past those attempts, the job goes `dead` and support replays it.
- **Posted nights:** `reservation_night.posted_posting_id` gains its FK to `folio_posting`. The posted-night guard now also refuses changing it once set (`SF001`).
- **Page:**
  - "Start night audit" opens the inline confirmation.
  - The run panel lists the six steps with what each did, and refreshes every 2 s while the run is pending or running.
  - A failed step says so in the user's language, with Retry. The raw error sits in a "Technical detail" disclosure, untranslated.
  - After success, the page shows the next business date and a line saying when the last audit finished.
- **Tests:**
  - integration: the full audit on fixtures;
  - a crash mid step 2 (a test trigger fails the second room charge): nothing posted, retried, each night and fee posted once;
  - start rules;
  - postings refused while auditing (`SF002`) and on the closed day;
  - UI tests;
  - E2E `NightAudit.e2e.ts` (book → check in → audit with the real worker → check out with the invoice; needs the Clerk test user and Redis).

*As built (Unit 4.11), scheduled audit, reports and exports:*
- **Scheduler tick:**
  - A repeatable BullMQ job `night_audit.tick` (platform topic, `* * * * *`, `night-audit` queue) runs `queueDueAudits`. It finds active properties with a `night_audit_time` whose current business day is `open`, and emits `night_audit.scheduled` for each one that is due. The dedupe key is `<property>:<business date>`, so the run queues once per day even though the tick fires every minute.
  - The due time comes from `auditDueAt(businessDate, time, timezone)` (`night-audit/schedule.ts`, pure). A time before 12:00 means the morning after the business date, and 12:00 or later means the evening of it. The property-local wall time is turned into an instant with the new `localInstant` (`utils/BusinessDate.ts`). It handles any offset, including +05:45. A wall time that repeats takes the earlier instant; one skipped by DST takes the later one.
- **Scheduled start** (`startScheduledAudit`):
  - It locks the business day and does nothing if the date moved on or the day isn't `open` (someone ran it by hand).
  - Otherwise it acknowledges every open pre-check item as `system` with a note, writes a system audit entry, and starts the run with `trigger = 'scheduled'`, as user `system`.
  - The run records how many items it acknowledged itself (`night_audit_run.auto_acknowledged`, migration `0055`). The run panel and the pre-checks show that, so the morning team can review what the night didn't look at.
- **Reports** (`features/reports`, permission `reports.read`, page `/dashboard/[propertySlug]/reports`): `runReport(tx, scope, {report, from, to})` returns a `ReportTable` (typed columns, rows, totals). Money is minor-unit strings and percentages are bps. Ranges are at most 366 days.
  - **Daily revenue** (retired by ADR-041): charge postings by business date and charge code. Its one-day form lives on as the workbook's revenue section; old exports stay downloadable.
  - **Occupancy/ADR/RevPAR:** from `daily_stat`, so only audited days. Range totals recompute the ratios from the summed figures, not as an average of the daily ratios.
  - **Arrivals and departures:** by arrival and departure date. Cancelled and no-show bookings give an arrival row with their status, but no departure.
  - **In house** (as of a date): `checked_in`/`checked_out` stays that cover the date, with the room assigned that night. Since ADR-041 also: who booked it (company or agency account, else group block, else OTA), the source, that night's plan and price (`reservation_night`), days to check-out, and the balance of the stay's folios at the end of the date (postings up to that business date). It is the page's default report.
  - **Payments by method:** received and refunded from `payment`, and the net.
  - **Tax summary:** by tax code. The taxable amount is the charge plus the taxes before it in the compound order, so VAT's base includes the service charge.
  - **Trial balance** (as of a date): `trialBalanceRows`, now shared with the accounting page.
- **Exports:**
  - `report_export` (migrations `0056`/`0057`; RLS, `tenant_isolation`, no DELETE grant) holds report, range, format (`csv`/`xlsx`), locale, status, `file_key`, row count, size, error, requester and optional `night_audit_run_id`.
  - The action `report.export` (permission `reports.read`) inserts the row and emits `report.export` on the `exports` queue. It is refused with `CONFLICT` `format: ['storage']` when S3 isn't configured.
  - The job locks the row, skips one that is already finished, runs the report, writes the file to `org/<org>/property/<property>/report_export/<id>.<ext>`, and marks it `succeeded`. A failure is recorded on the row (`failed`, with the error) instead of being retried.
  - Headings and enum values come from the locale files in the language asked for. Money is written as exact decimal strings.
  - `report.download` returns a short presigned GET, named `<slug>_<report>_<range>.<ext>`, and audits it.
- **Files without a dependency** (`server/spreadsheet.ts`):
  - **CSV:** UTF-8 with BOM, so Excel reads Devanagari; CRLF; RFC 4180 quoting. Text that starts with `= + - @` gets a leading `'` against formula injection.
  - **XLSX:** a minimal single-sheet package zipped with `node:zlib`. It has inline strings, a bold frozen header, and number formats for integers, money (`#,##0.00`) and percent. Numbers stay exact decimal strings. The package was checked with openpyxl. Unit 6.1's importer still brings `exceljs` for *reading*.
- **Night audit step 6** queues the closed day's **night audit report** (ADR-041): one XLSX workbook (`report = 'night_audit'`, migration `0120`), linked to the run (`{ exports: 1, exportId }`). Without storage it records `{ exports: 0, reason: 'storage_not_configured' }` and the audit still succeeds.
  - **Sheet 1, Night audit:** the property and date; the day's figures (rooms available and sold, occupancy, ADR, RevPAR, room revenue, arrivals, departures, no-shows from `daily_stat`, guests in house, net payments, what guests in house owe); every room in house (the In house report); revenue by charge code. Several tables on one sheet, so titles and headings are bold cells and no row is frozen.
  - **Sheets 2 and 3:** payments by method and the tax summary for the day.
  - `server/spreadsheet.ts` gained `toWorkbook(sheets)` (several sheets, unique names, bold cells, column widths from the content).
  - The night audit page shows the closed day's report under the "last audit" note: download when ready, "Preparing" (polling) while the job runs, and **Make the report** when it failed or storage was off. That button is the action `report.export_night_audit` (`reports.read`), for a closed date only (`date < business date`). A queued export of the retired `revenue` report fails with `report_retired`.
- **Not built:** the audit log extract in FR-14.5. It needs an audit-read permission that the PRD matrix doesn't have yet; it is deferred to the audit log viewer.
- **Tests:**
  - unit: due times for Kathmandu (+05:45), Kolkata, UTC, New York (EST/EDT), Chatham (+13:45) and DST gap/overlap; CSV quoting and injection; XLSX package round-trip with CRCs;
  - integration: each report's figures on an audited fixture day; export job, file contents in `en` and `ne`, and download link; step 6 queueing; refusals (no storage, unfinished file, no permission); scheduled audit (due, dedupe, auto-ack, system actor) and skips; RLS for `report_export`;
  - UI tests for the reports page.

*As built (Unit 5.1), restaurant roles:*
- Migration `0058_restaurant-roles` adds `kitchen_staff` and `waiter` to `property_role` (two `ALTER TYPE … ADD VALUE`, nothing else in the file).
- `rbac.ts` adds the nine `menu.*`, `room_qr.*` and `kot.*` permissions and the two roles. The general manager gets them through "everything but `org.billing.manage`". The PRD §3 matrix gained the KIT and WTR columns and the nine rows; `rbac.test.ts` maps the new columns and checks that neither new role holds a guest, folio, reservation, rate, payment or invoice permission.
- A GM can grant both roles (they are below GM). The staff page lists them with labels in `en` and `ne`. No new page yet: a kitchen or waiter user sees the property name on the property home (it shows the front-desk board only with `reservation.read`) until Units 5.6 and 5.7 add their screens.

*As built (Unit 5.2), menu catalog:*
- **Tables** (`features/restaurant/schema.ts`; migrations `0059_menu` and `0060_menu-rls`): `menu_category` and `menu_item` as in §6.3. Grants are SELECT, INSERT and UPDATE. Database checks:
  - name lengths; code format `^[A-Z0-9][A-Z0-9-]{0,11}$`;
  - descriptions ≤ 300 characters;
  - `price_minor > 0`, three-letter currency, prep 0–240 minutes;
  - `unique(property_id, lower(name))` for categories and `unique(property_id, code)` for items;
  - composite FKs to the category and the charge code; `unique(org, property, id)` on both tables as FK targets for Unit 5.4.
- **Service** (`service/menu.ts`): create and update for both, switch on and off, and the sold-out switch.
  - **Charge code:** an item's code must exist at the property, be category `fnb` (`not_fnb`) and be active.
  - **Price:** typed as a decimal string, converted with `toMinor` in the property currency (`decimals` on too many places). The item stores that currency.
  - **Categories:** switching one off is refused while it has active items (`has_items`). An item can't be added to, or switched back on in, a switched-off category.
  - **Sold out:** the switch applies only to active items.
  - **Audit:** updates log only the changed fields, prices as decimal strings.
- **Actions** (`actions.ts`): `menu_category.create` / `.update` / `.set_active`, `menu_item.create` / `.update` / `.set_active` (`menu.manage`), and `menu_item.set_availability` (`menu.availability`, audited as `menu_item.sold_out` / `menu_item.available`). These are more granular than the plan's `menu.category.save` / `menu.item.save`, matching the rooms page's create, update and set-active split.
- **Page** `/dashboard/[propertySlug]/settings/menu` (`menu.read`, nav link "Menu"): categories table, then items grouped by category, with side-sheet editors. The sold-out switch is a row action for `menu.availability`. On phones Edit is hidden when that switch shows, so the row fits. Kitchen staff get the list with only the switch.
- **No `features/restaurant/index.ts` yet:** nothing outside the feature imports it until Unit 5.3.
- **Tests:**
  - integration: create and list, refusals, the audited price change, category and item switch rules, kitchen versus waiter versus housekeeping permissions;
  - RLS isolation and the missing DELETE grant for both tables;
  - UI: listing, adding, field errors from the server, editing, the in-sheet conflict message, the kitchen view, the empty state.

*As built (Unit 5.3), room QR codes and the public guest menu:*
- **Table** `room_qr` (migrations `0061_room-qr` and `0062_room-qr-rls`) as in §6.3, with RLS and S/I/U grants. The token format is checked: 43 base64url characters.
- **Codes are created by the database, not the inventory service:** an `AFTER INSERT` trigger on `room` (`stayflo_room_qr_on_room`, running as the inserting role, so RLS checks the row) gives every new room a code. It covers settings, bulk add and the Unit 6.x import alike, and inventory doesn't depend on the restaurant feature. The migration backfilled existing rooms.
  - `stayflo_new_room_token()` builds 32 bytes from two `gen_random_uuid()` values (244 random bits; no pgcrypto, which PGlite lacks).
  - The rotate action uses `crypto.randomBytes(32)`.
- **Resolver:** `stayflo_resolve_room_qr(token)` is `SECURITY DEFINER`, granted to `stayflo_app` only (revoked from PUBLIC). It returns org, property and room for an active room at an active property.
- **New kernel helper `withAnonymous()`** (`server/db.ts`, over `anonymousTransaction` in `server/tx.ts`): a transaction as `stayflo_app` with `app.org_id = ''`, so RLS shows no tenant rows at all. The public page calls the resolver in it, then switches to `withTenant` for the returned org.
  - Unlike `withSystem()` it bypasses nothing, so it needs no lint restriction.
  - `resolveRoomQr()` refuses anything not shaped like a token before querying.
- **Action:** `room_qr.rotate` (`room_qr.manage`) replaces the token in place (upsert). The audit records `room_qr.rotated` with the room number, never the token.
- **Staff page** `/dashboard/[propertySlug]/settings/room-qr` (nav "Room QR codes", `room_qr.manage`; others get 404):
  - one card per active room, with the scan line printed in English and Nepali whatever the staff locale;
  - "Print all", and print one card (the others are hidden for that print);
  - "New code" with an in-card confirmation.
  - The QR encodes `${NEXT_PUBLIC_APP_URL}/r/<token>` (default locale); the guest switches language on the page.
- **Guest page** `/[locale]/r/[token]` (`(guest)` route group, `force-dynamic`, `noindex`, `referrer: no-referrer`). `getGuestMenu(token)` returns the menu or null.
  - **Null:** for an unknown or replaced code, an inactive room or property, or no `checked_in` reservation holding the room on the business date. A guest departing today still counts until checked out. All of these render one neutral "Ordering isn't available for this room" page.
  - **Items:** active, available items in active categories only.
  - **Taxes:** read from each item's charge code (`chargeTaxesIn`), filtered to the business date. They are stated as one line, or one line per distinct tax set naming its categories.
  - **Nepali:** uses the hotel's Nepali names when given, with Devanagari digits.
  - Until Unit 5.5 the page ends with "To order, call reception."
- **Tests:**
  - integration: codes for every room, including inserts as `stayflo_app`; the resolver for another tenant, junk, an inactive room or property, and anonymous reads (none); rotation kills the old code and keeps the token out of the audit; permissions; the menu and stay rules; the function catalogue;
  - the RLS isolation and no-DELETE checks;
  - UI: the guest menu at 390 px in `en` and `ne`, differing tax sets, the unavailable page, and the QR sheet (print, confirmed replace, empty).
- **Not verified in a real browser:** the print layout. It is built from `print:` utilities, and the test browser can't emulate print media.

*As built (Unit 5.4), kitchen orders and staff room-service orders:*
- **Tables:** `kot_sequence`, `kitchen_order` and `kitchen_order_item` as in §6.3 (migrations `0063_kitchen-orders`, `0064_kitchen-orders-rls`). Enums `kitchen_order_source` and `kitchen_order_status`. RLS and S/I/U grants on all three.
- **Checks:**
  - cancelled ⇔ `cancelled_at` + a 3–200 character reason;
  - delivered ⇔ `delivered_at`;
  - quantity 1–50, price > 0, notes ≤ 300 / 200 characters;
  - `posting_id` → `folio_posting(id)`.
- **Triggers (`SF001`):** `stayflo_guard_kitchen_order` freezes delivered and cancelled orders, refuses deletes, and keeps the ticket, stay and origin columns fixed while the status moves. `stayflo_guard_kitchen_order_item` lets a line change only `posting_id`, once, from null.
- **Shared stay rule:** `service/stay.ts` `orderingStay(tx, scope, businessDate, { roomId } | { reservationId })`. It finds a `checked_in` reservation holding the room on the business date, or on departure day until check-out, and returns room number and guest name. The guest menu (5.3) now uses it too.
- **`placeOrder(tx, scope, stay, { items, note, source, placedBy })`** (`service/orders.ts`), shared with Unit 5.5:
  - every item must be active, available and in an active category, or nothing is placed and `CONFLICT` lists `unavailable` ids;
  - takes the day's KOT number by upsert on `kot_sequence`, as `invoice_sequence` does;
  - inserts the order and lines with snapshots of name, charge code, price and currency.
  - `placeStaffOrder` wraps it for `kitchen_order.place` (`kot.order`, idempotent): a stay that can't order → `CONFLICT reservationId: not_in_house`; audit `kitchen_order.placed` with KOT number, room, lines and total.
- **Check-out guard:** `@/features/restaurant` (new barrel) exports `openOrdersFor(tx, scope, reservationId)`. `frontdesk.checkOut` refuses with `CONFLICT kitchenOrders: [KOT numbers]` before the balance check, and the check-out sheet names the tickets.
- **UI:**
  - `RoomServiceProvider` and `RoomServiceButton` (one side sheet per page), plus `RoomServicePanel` on the reservation page: orders newest first, with the button while checked in.
  - The front-desk board gained a generic `tools` prop: per-row nodes by reservation id, built on the server page. It shows "Room service" on in-house rows and on departures still checked in, without the frontdesk feature importing restaurant UI.
  - Staff search dishes, set quantities and notes, and see the subtotal before taxes.
- **Waiters** hold `kot.order` but not `reservation.read`, so they can't reach either screen yet. Their own screen is Unit 5.7's `/waiter`.
- **Tests:**
  - integration (`tests/integration/kitchen-orders.int.test.ts`): consecutive numbers and a new day restarting at 1, snapshots surviving a menu change, refusals using no number, roles, idempotent retry, the frozen-row triggers, and the check-out guard;
  - real Postgres (`orders.pg.test.ts`): 21 concurrent orders, one rolled back, give exactly 1–20;
  - RLS isolation and no-DELETE checks for the three tables;
  - UI: building and sending an order, search, sold-out handling, the reservation panel.

*As built (Unit 5.5), guest QR self-ordering:*
- **Migrations:** `0065_guest-ordering` adds `audit_actor_type` value `guest`, the `guest_attempt_kind` enum and `guest_access_attempt` (indexes per room and per `ip_hash`). `0066_guest-ordering-rls` adds RLS and grants S/I only: attempts are never changed, and the 7-day prune is the worker's (Unit 5.7).
- **Kernel:**
  - `guestAction({ name, input, idempotent, resolve })` (`src/server/guest-action.ts`): `resolve` (supplied by the feature) → Zod → idempotency (`idempotency_key`, user `guest:<reservation>`) → handler in `withTenant` → mandatory audit through `recordGuestAudit` (`actor_type = guest`). The kernel knows nothing about rooms.
  - `toFailure` is shared with `action()`. New error code `RATE_LIMITED`, with `fieldErrors.retryAfter` in seconds.
- **Session** (`restaurant/service/guest.ts`):
  - `verifyGuestStay` (a plain server action, since it creates the session) compares the normalized last name: NFD, marks stripped, case and spaces folded; the first name when the last is empty.
  - On success it sets `stayflo_guest` = `<reservation>.<expires>.<HMAC>`. The MAC covers token, reservation, room and expiry, so another room, another hotel, a forged reservation or a replaced code fails.
  - The key is derived from `ENCRYPTION_KEY` (`HMAC(key, "stayflo.guest-session.v1")`); without one, guest ordering is unavailable.
  - Expiry: the end of the departure day in hotel time, but at least 12 hours ahead, since the business date can lag the clock until night audit. The stay is what really ends access: every call re-resolves the token and requires a `checked_in` stay holding the room.
  - Missing or invalid session → `UNAUTHENTICATED` (the page asks for the name). No orderable stay → `NOT_FOUND` (the neutral page).
- **Rate limit** (`GUEST_LIMITS` in `model.ts`):
  - wrong names: 5 per room per 15 min, and 20 per address per hour;
  - orders: 10 per room per hour.
  - Each verify try is committed before the answer, so refusals count.
  - Deviation from the plan above: a verify refused *during* a lockout is not recorded, so a guest retrying doesn't extend their own lockout. A refused order is recorded with `ok = false`, which the order limit doesn't count.
  - The address is the first `x-forwarded-for` entry, stored only as an HMAC. Behind a proxy that doesn't overwrite the header, the per-address limit can be dodged, but the per-room limit still holds.
- **Orders:**
  - `placeGuestOrder` (`kitchen_order.guest_place`, idempotent) reuses `placeOrder` with `source = guest_qr` and `placed_by = guest:<reservation>`, and records the order attempt in the same transaction.
  - `cancelGuestOrder` (`kitchen_order.guest_cancel`) is one conditional UPDATE (`status = placed` and the session's own reservation); anything else → `CONFLICT`. The reason is a fixed "Cancelled by the guest".
  - `getGuestSession(token)` gives the page `{ verified, orders }`. Staff cancel reasons are blanked for the guest.
- **UI** (`GuestMenu`, now a client component):
  - The read-only menu plus a "Order to your room" last-name card. After verification each dish gets Add / − qty +, with a per-dish kitchen note.
  - The cart sits at the end, with order note, subtotal, an estimated service charge and VAT, and an estimated total. Taxes are computed per charge code in compound order with the folio's rounding; delivery posts the exact amounts.
  - A fixed bar shows count, total and "Review order" while the cart is off screen.
  - "Your orders" lists the stay's orders with guest-worded statuses. It refreshes every 20 s while one is open and has a Refresh button. "Cancel order" asks inline while the order is `placed`.
- **Tests:**
  - integration (`guest.int.test.ts`): name matching and the guest audit row; room lockout and recovery; address lockout per address; order without a session, idempotent retry and guest audit; sold-out dish and the eleventh order; the cookie ignored for another room, another hotel, a forged reservation, a replaced code and a checked-out stay; guest cancel only while placed, and only their own;
  - RLS isolation and no-DELETE/UPDATE checks for `guest_access_attempt`;
  - UI: verification errors, cart, estimate and payload, sold-out marking, order list and cancel.

*As built (Unit 5.6), kitchen display:*
- **No schema change.** The status columns and freeze triggers from 5.4 carry it.
- **Service** (`restaurant/service/kitchen.ts`):
  - `startOrder` (placed → preparing, `preparing_at`), `markReady` (preparing → ready, `ready_at`) and `cancelOrder` (placed, preparing or ready → cancelled, with `cancelled_at`, `cancelled_by` and a 3–200 character reason) are each one conditional `UPDATE … WHERE status IN (expected)`.
  - Zero rows → `NOT_FOUND`, or `CONFLICT` with `fieldErrors.status = [current status]`, so of two cooks pressing at once exactly one wins.
  - Audits `kitchen_order.started`, `.ready` and `.cancelled` (the reason in `reason`). Cancelling posts nothing, because nothing is billed before delivery.
- **Actions:** `kitchen_order.start` and `kitchen_order.ready` (`kot.prepare`), and `kitchen_order.cancel` (`kot.cancel`). All are idempotent, so a network retry replays the first answer. The plan's names were `kot.start` and `kot.ready`; they are named like `kitchen_order.place` instead.
- **Query:** `getKitchenBoard(ctx)` returns every placed, preparing or ready ticket of the property, of any business date, oldest first. Each has room number, guest name snapshot, note, lines, and an estimate (the slowest dish's *current* `avg_prep_minutes`; there is no prep-time snapshot). It also returns `now` from the database, so elapsed times don't depend on the tablet's clock.
- **UI** (`KitchenBoard`, page `/dashboard/[propertySlug]/kitchen`, nav "Kitchen" for `kot.read`):
  - three lanes, refreshed with `router.refresh()` every 5 s;
  - new tickets are found by comparing ids across refreshes (derived state, no effect), marked "New", counted in `document.title`, and chime through Web Audio once sound is turned on; touching or typing on the board acknowledges them;
  - a ticket past its estimate turns **Overdue Amber**, a new token `--overdue` (DESIGN.md, `.impeccable/design.json`) that means only that;
  - keyboard: arrows, Enter and C, handled only while a ticket itself has focus;
  - cancel is inline with a required reason.
- **Tests:**
  - integration (`kitchen.int.test.ts`): the full path with timestamps, audit and board contents; out-of-order moves; two concurrent starts give one success; idempotent replay; unknown ticket; reason validation; cancel from new and from ready, then the ticket is frozen and off the board; roles (waiter and front desk can't, the front office manager can only cancel);
  - UI: lanes, late state, buttons and keyboard, cancel reason, someone else moved it first, the new-ticket mark and title, read-only.

*As built (Unit 5.7), waiter delivery and folio posting:*
- **Migration `0067_restaurant-delivery`:** `posting_source` gains `restaurant`, and `night_audit_precheck` gains `kitchen_order`.
- **Exactly-once backstop (deviation):**
  - The plan said to recreate `folio_posting_source_unique` to include `restaurant`. Drizzle runs all pending migrations in one transaction, and Postgres refuses to use an enum value added in the same transaction.
  - So a separate partial unique index, `folio_posting_restaurant_unique (source_ref) WHERE source_ref LIKE 'kot:%'`, covers top-level, non-reversal postings. It gives the same guarantee without naming the new value.
- **`folio.postRestaurantCharges(tx, scope, order)`** (`folio/service/ledger.ts`, exported from `@/features/folio`):
  - locks window 1 of the stay and, for each charge code, routes the charge (`routeCharge`, so routing rules can send food to another window) and locks that folio;
  - posts one charge with quantity 1 and description `KOT <n> · <charge code name>`, with `source = restaurant` and `source_ref = kot:<order>:<charge_code>`;
  - taxes come from the charge code's tax rules as for any charge (FOOD 1,000 → SC 100 → VAT 143).
  - It posts on the property's **current** business date. An order placed before the audit and delivered after it bills on the new day, and its KOT keeps its own date. A day in `auditing` raises `SF002`, which becomes `CONFLICT {businessDate: ['auditing']}`, and the whole delivery rolls back.
- **Delivery** (`restaurant/service/kitchen.ts` `deliverOrder`, action `kitchen_order.deliver`, permission `kot.deliver`, idempotent):
  - in one transaction: `SELECT … FOR UPDATE` on the order; not `ready` → `CONFLICT {status: [current]}`;
  - sums the line totals per charge code, posts them, sets each line's `posting_id`, then `ready → delivered` with `delivered_at` and `delivered_by`;
  - audits `kitchen_order.delivered` with the postings.
  - A second waiter delivering at the same moment waits on the row lock and then gets `CONFLICT {status: ['delivered']}`. Checkout's open-orders guard (5.4) clears once the order is delivered.
- **Night audit:** a new pre-check `kitchen_order` lists the property's placed, preparing and ready orders with room, guest and status. Like the others it can be acknowledged, and acknowledged orders carry over to the next day.
- **Prune:** the topic `restaurant.prune_guest_attempts` (platform, daily at 21:00 UTC, 02:45 Kathmandu) deletes `guest_access_attempt` rows older than 7 days in a system transaction. The rate limits look back at most an hour.
- **UI:**
  - `WaiterList` on `/dashboard/[propertySlug]/waiter` (`kot.read`; the button needs `kot.deliver`, as does the nav link "Waiter") is phone first: ready orders, longest waiting first, with the room large, KOT, guest, "Ready N min", lines, note, and a full-width "Delivered to room N".
  - The live behaviour (5 s refresh, new-ticket detection, chime, title count) moved into a shared hook, `useLiveTickets`, used by the kitchen display too.
  - `KitchenTicket` gains `readyAt`.
- **Tests:**
  - integration (`tests/integration/restaurant-delivery.int.test.ts`): postings with taxes, window and lines; 1,000/100/143; a double delivery and a not-ready order; routing to window 2; auditing rolls back and then bills on the next business date; roles and the checkout guard; the pre-check and its acknowledgement; the prune;
  - real Postgres (`orders.pg.test.ts`): five concurrent deliveries give one set of postings;
  - UI (`waiter.test.tsx`);
  - E2E `RoomService.e2e.ts`: QR order → kitchen → waiter → folio. It needs the Clerk test user and `ENCRYPTION_KEY`, like the other signed-in E2Es.

### 7.2 CSV / Excel bulk migration & rollback

```mermaid
flowchart TD
  U["User uploads CSV or XLSX<br/>presigned PUT to S3"] --> B["import_batch status=uploaded"]
  B -->|"outbox import.parse"| P["Worker parses stream<br/>papaparse or exceljs<br/>import_row raw, chunks of 1000"]
  P --> M["User maps columns<br/>apply or save import_template"]
  M -->|"outbox import.validate"| V["Worker validates each row<br/>Zod + reference lookups<br/>+ availability dry-run"]
  V --> R{"Dry-run report<br/>valid / invalid / warnings"}
  R -->|"fix file and re-upload"| U
  R -->|"confirm commit"| C["Worker commits in chunks of 200<br/>each chunk one tx via domain services<br/>tag rows with import_batch_id"]
  C -->|"a row is refused"| F["Savepoint rolled back<br/>row invalid with why<br/>the chunk goes on"]
  C --> D["status=committed<br/>summary + audit_log"]
  D -->|"user requests rollback"| RB{"Any committed row referenced<br/>since import? folio postings,<br/>check-in, assignments by users"}
  RB -->|"no"| X["Worker deletes in reverse order<br/>reservations, guests, rooms, room types<br/>menu items, then menu categories<br/>releases inventory via service<br/>status=rolled_back"]
  RB -->|"yes"| BL["Rollback blocked<br/>report of blocking rows"]
```

- **Upload and parse** (Unit 6.1):
  - The page lives at `/dashboard/imports` (group level). The browser asks `requestImportUpload` for a key and a five-minute PUT URL signed for the exact type and size (≤ 20 MB), uploads straight to S3, then calls `import.create`. That action checks the key is the scope's, checks the object is there at the announced size (HEAD), takes the `(prop, entity)` slot and emits `import.parse`.
  - Keys: `org/{org}/property/{prop}/import_file/{uuid}.csv|xlsx`, and `org/{org}/import_file/…` for guests, which have no property.
  - Permission: `import.manage` on the batch's property, or on any property for guests; org admins always.
  - The `import.parse` job reads the object and stages every data row in the job's one transaction (inserts of 1,000), so a retried job starts clean. CSV: the encoding comes from the byte order mark (UTF-8, UTF-16), else UTF-8 if valid, else Windows-1252; the delimiter (comma, tab, semicolon, pipe) is the one the header line uses most. XLSX: the first worksheet, cells as the text the user sees (dates `YYYY-MM-DD`, formula results, rich text). Blank rows are skipped and counted; rows keep their spreadsheet numbers.
  - A file the engine can't read ends the batch `failed` with a code: `empty`, `unreadable`, `too_many_rows` (> 50,000), `too_many_columns` (> 200), `file_missing`, `storage`. Outages throw, and the job is retried.
  - Discarding deletes the staged rows; the uploaded object is left for the bucket's lifecycle rule to expire.
- **Column mapping** (Unit 6.2):
  - The field catalog per entity, the cell transforms and the row mapper live in `features/imports/fields.ts`, pure and client-safe, so the mapper previews in the browser with the same code the validate job (6.3) runs on every row. Auto-suggest (`suggest.ts`) scores each heading against a field's key and synonyms (English and Nepali): exact, spacing-only difference, all words plus one, else bigram likeness; best pairs win, one field per column.
  - A mapping is `{ field: { column, format? } }`, keyed by heading, so a template fits the next export from the same system. Applying a template keeps only the fields whose heading is in this file.
  - Transforms: dates are read in the mapping's order (`ymd`, `dmy`, `mdy`, or `bs`, converted with `bsToAd`); a year-first value is always year-month-day; Devanagari digits are read too. Phones use the guest form's `normalizePhone` (+977). A full-name field fills first and last name when those aren't mapped (last word, or `Last, First`). Prices strip `Rs`/`रु`/commas and go through `toMinor` in the property's currency; too many decimals is a row error. Yes/no accepts veg/non-veg and Nepali हो/होइन. Countries accept codes, English names and nationalities.
  - `import.map` saves a complete mapping (every required field, and one of each group such as full or first name, departure or nights) for a `parsed` or `validated` batch; re-mapping a validated batch returns it to `parsed`. `import.template.save` saves or replaces a group template, which may be partial.
- **Staging validation** (Unit 6.3):
  - "Check rows" (`import.validate`, for a mapped `parsed` or `validated` batch) resets the rows, sets `validating` and emits `import.validate`. Mapping ID or passport numbers needs `guest.pii.read`. Re-mapping also resets the rows and the check's counts.
  - The job maps every row with `fields.ts`, then checks it against the file and the hotel's data in one transaction, reading reference data in bulk (no query per row), and writes each row's `status`, `mapped`, `errors` and `warnings` in statements of 500. It writes nothing else. One problem per field is kept: a cell that couldn't be read wins.
  - Rooms: a number at the property or earlier in the file; a room type by code, active; an unknown code with a type name is a type to create (occupancy from the first row naming it, defaults base 2, max 2, children 0), and every row of it must describe it the same way.
  - Guests, and the guest of a reservation: an email or phone already on a profile, or on an earlier row, is a warning: the row is linked, not duplicated.
  - Reservations: arrival on or after the business date; departure from `departure` or `arrival + nights`, after the arrival, at most 30 nights, within the sellable horizon; room type, rate plan (the property's first active plan by sort when the file has none) and room by number, of that type. Then an availability dry run in file order: every night needs a room of the type left (`physical − out_of_order + allowance − sold`, stop-sell is none) after the rows above it, and a named room must be free of stays and blocks in the hotel and in the file. Rate restrictions and missing prices are checked when the row is committed (6.4) through `createReservation`.
  - Menu items: the charge code active and `fnb`; an item code once in the file and not at the property; categories matched by name, any case, the rest counted as created.
  - `counts` gains `valid`, `invalid`, `warnings` and what the import creates or links (`newRoomTypes`, `newCategories`, `newGuests`, `linkedGuests`). The report pages the rows 50 at a time, filtered to all, invalid or warnings (`?show=`, `?page=`). The problems file (`importProblemsFile`, a read-only server function) is a CSV of the invalid and warned rows as in the file, plus a translated Problems column.
- **Commits use domain services**, not raw inserts. So imported reservations pass the same inventory and exclusion constraints, and conflicts surface as row errors.
- **Idempotency:** each chunk job key is `import:{batch}:{chunkNo}`. Committed rows store `target_id`, so a retried chunk skips them.
- **Rollback safety:** a reference check runs under `SELECT … FOR UPDATE` on the batch's target rows, and the delete happens in the same tx. Historical folios and ledger imports are out of MVP scope.
- **Commit** (Unit 6.4, FR-15.4):
  - "Import N rows" (`import.commit`, a `validated` batch with valid rows) needs, besides `import.manage`, what the rows create by hand on the batch's property: `inventory.manage` (rooms), `guest.manage` (guests), `reservation.create` and `guest.manage` (+ `room.assign` when a room number is mapped, `reservation.override_rate` when a nightly rate is), `menu.manage` (menu items), and `guest.pii.read` for ID numbers. It records the user as the batch's `actor` and emits `import.commit {batch, chunk 0}`.
  - Each `import.commit` job takes the next 200 `valid` rows in file order and runs each through the owning feature's create service (`createRoomType`/`createRoom`, `createGuest`, `createReservation` + `assignRoom`, `createCategory`/`createItem`), building its input with that feature's own Zod schema, in a savepoint, as the actor (a context from `actor`, like the night audit's `propertyContext`), so audit rows name the user. The services take an optional import tag and set `import_batch_id`.
  - A refused row is rolled back to its savepoint and marked `invalid` with a code on the field that caused it (`no_availability`, `rate_restricted`, `no_price`, `room_taken`, `commit_conflict`, …; `_row` when no field fits). Rate restrictions and missing prices, which the check doesn't look at, surface here.
  - Guests: a row whose email or phone is already on a profile (including one this batch just created) is `skipped` and points at that guest. Reservations: the guest is found the same way or created, tagged; the stay is `source = import`; a mapped nightly rate becomes an override with the reason "Imported from <file>". `external_ref` stays on the staged row only.
  - A chunk that filled up queues the next under its dedupe key; the last marks the batch `committed` with `counts.committed`, `linked` and `failed`.
- **Rollback** (Unit 6.4, FR-15.5):
  - `import.rollback` (a `committed` batch, the same permissions) sets `rolling_back` and emits one job. Under `FOR UPDATE` each owning feature lists what of the batch is in use: a reservation not `confirmed`, or with folio activity (postings, payments, payment requests, invoices, routing), a kitchen order or a registration; a room ever held, cleaned, logged, ordered from or repaired; a room type with bookings, rates or rooms from elsewhere; a guest with a stay outside the batch; a menu item on any kitchen order. Anything found goes back to `committed` with `blockers` (kind, label, reason, row) and an audit row `outcome = denied`; nothing is removed.
  - Otherwise, in a savepoint, newest first: reservations give their nights back (`adjustInventory`), then their room holds, nights, folio windows (`removeReservationFolios`) and the reservations go; then the batch's guests. Rooms go with their QR codes, the room types that stay get `physical` recounted (refused as `rooms_sold` if that would oversell), then the batch's room types with their inventory nights. Menu items go, then the batch's categories no other item uses. Rows become `rolled_back`, the batch `rolled_back`.
  - **How the app deletes what it never deletes:** `stayflo_app` is granted DELETE on `room_type`, `room`, `guest`, `reservation`, `menu_category`, `menu_item`, and on the rows their create services make with them (`room_type_inventory`, `room_qr`, `room_assignment`, `folio`), and each gets a `RESTRICTIVE` policy `import_rollback_only` FOR DELETE: the row must carry `import_batch_id`, or belong to a row that does. Any other delete deletes nothing, whatever the code asks. The FKs (no cascade) still hold anything referenced. Chosen over a `SECURITY DEFINER` function so the deletes stay in the owning features' services, under RLS, in the job's transaction.
- **Menu items** (Unit 6.2–6.4):
  - Mapping: `category` is matched case-insensitively and created if missing (tagged with the batch); `charge_code` is matched by code and must be category `fnb`; `price` is a decimal converted with `toMinor` for the property currency (too many decimals is a row error, never rounded); `is_veg` accepts yes/no/1/0/veg/non-veg; `avg_prep_minutes`, `code` and `name_ne` are optional.
  - Validation: a duplicate `code` in the file or at the property, an unknown or non-`fnb` charge code, and a bad price are row errors.
  - Commit creates categories, then items, through the menu service.
  - Rollback deletes the batch's items, then the categories the batch created that no other item uses. It is blocked when any `kitchen_order_item` references one of the batch's items, and the report lists those items.

### 7.3 Night audit & folio ledger

```mermaid
flowchart TD
  S["Night auditor opens Night Audit"] --> PC["Pre-checks read-only<br/>arrivals not checked in<br/>departures not checked out<br/>open folios with balance<br/>pending payment intents"]
  PC -->|"resolve or acknowledge"| ST["Start: night_audit_run pending<br/>business_day status=auditing<br/>outbox night_audit.run"]
  SCH["Scheduler tick each minute<br/>property local time past night_audit_time"] --> ST
  ST --> W["Worker job per property<br/>jobId = run id"]
  W --> S1["Step 1 no-shows<br/>mark per policy, release inventory,<br/>post no-show fee"]
  S1 --> S2["Step 2 room charges<br/>for each in-house reservation_night<br/>post room charge + tax lines<br/>idempotent via posted_posting_id"]
  S2 --> S3["Step 3 journal<br/>summarize postings into<br/>balanced journal_entry per business date"]
  S3 --> S4["Step 4 statistics<br/>daily_stat occupancy, ADR, RevPAR"]
  S4 --> S5["Step 5 close day atomically<br/>business_day closed<br/>property.current_business_date + 1<br/>open next business_day<br/>generate HK tasks"]
  S5 --> S6["Step 6 outbox report exports"]
  S1 -.->|"failure: step failed,<br/>retry resumes at failed step"| W
```

**Ledger rules**

- A posting is a signed amount on a folio. Charges are `+`, payments and refunds are `−` and `+` respectively. **Balance = Σ amount_minor.** It is computed, never stored mutably.
- **Tax calculation** is a pure function `computeTaxes(charge, chargeTaxes) → lines[]` (as built in Unit 4.1; the charge carries the amount, nights, persons, the inclusive flag and the business date), applied in `compound_order`. Nepal example: room NPR 10,000 → service charge 10% = 1,000 → VAT 13% on 11,000 = 1,430. Rounding is half-up per line in minor units. Inclusive rates are back-calculated so lines sum exactly to the inclusive amount.
- **Routing:** at posting time, `routing_rule` decides which folio (window) a charge aimed at window 1 lands on: the most specific rule (charge code, then category, then all charges) in force on the business date.
- **Correction = reversal:** `reverse(postingId, reason)` inserts a negated posting with `reverses_posting_id`. Reversing a posting from a **closed** day posts the reversal on the current business date. Reversals need `folio.reverse`.
- **Journal:** each business day's postings are summarized into balanced entries:
  - Dr Guest Ledger / Cr Revenue / Cr VAT Payable / Cr Service Charge Payable.
  - Payments: Dr Cash/Bank/Wallet Clearing / Cr Guest Ledger.
  - City ledger transfers are journaled with the day's postings (§7.8); city ledger payments and write-offs are journaled when they are recorded.
- **Check-out** requires every folio of the reservation to have balance 0, or the user to have `folio.settle_with_balance`. It then issues invoices: one per folio, with a gap-free number.
- **Credit notes** replace voids. A credit note references the original invoice and reverses its postings.

---

### 7.4 Guest QR order, KOT & folio posting

```mermaid
sequenceDiagram
  autonumber
  actor G as Guest phone
  participant M as /r/[token] page
  participant GA as guestAction()
  participant DB as Postgres via withTenant
  actor K as Kitchen screen
  actor W as Waiter
  participant F as folio.postRestaurantCharges

  G->>M: scan room QR
  M->>DB: stayflo_resolve_room_qr(token) gives org, property, room
  M->>DB: checked_in stay covering the business date?
  M-->>G: menu, or "not available for this room"
  G->>GA: verify last name
  GA->>DB: count guest_access_attempt in window, record attempt
  GA-->>G: signed cookie bound to reservation and room
  G->>GA: submit order with idempotency key
  GA->>DB: BEGIN, lock kot_sequence, snapshot prices, insert order + items, audit as guest, COMMIT
  K->>DB: poll open orders every 5 s, alert on a new KOT
  K->>DB: placed to preparing to ready (conditional UPDATE)
  W->>DB: poll ready orders, alert
  W->>F: deliver
  F->>DB: BEGIN, lock order where status = ready, set delivered
  F->>DB: one charge per charge code to window 1, routing and taxes apply
  F->>DB: set item posting_id, audit, COMMIT
```

- **Room token:** the public page resolves the token with `stayflo_resolve_room_qr`, then works in `withTenant` for that org like any other request. An unknown or rotated token, an inactive room or property, and a room without a `checked_in` stay on the business date all show the same neutral page: it says ordering isn't available and gives no hint about the stay.
- **Verification:** the guest types the primary guest's last name. The comparison ignores case, accents and surrounding spaces; a guest with a single name (empty `last_name`) matches the first name. On success the response sets an HttpOnly, `SameSite=Lax`, path-scoped cookie: an HMAC (key from `KeyringEnv`) over reservation id, room id and expiry, expiring at the departure date's end in property time. A cookie for a stay that is no longer `checked_in`, or for another room, is ignored. Rotating the room's QR also invalidates cookies (the token is part of the MAC).
- **Rate limit:** `guest_access_attempt` rows in a sliding window, counted per room and per `ip_hash`: for example 5 failed verifications per room per 15 minutes, 20 per address per hour, and 10 orders per room per hour. Limits are constants in `restaurant/model.ts`. A refusal returns `RATE_LIMITED` with a retry time and is itself recorded. Counting happens in Postgres because the app has no Redis; the tables are small and pruned.
- **Placing an order** (guest or staff `kot.order`): one transaction checks the stay again (`checked_in`, covering `property.current_business_date`) and that each item is active and available, locks `kot_sequence` for the business date, and inserts the order and its items with snapshots of name, charge code and price. It audits with `actor_type = guest` (or the staff user) and is idempotent by key. A day in `auditing` doesn't block ordering: nothing is posted until delivery.
- **Kitchen and waiter:** both screens poll with `router.refresh()` and announce new rows with a short sound (after the first user gesture, as browsers require) and a count in the tab title. Every transition is a conditional `UPDATE … WHERE status = $expected`; zero rows means someone else moved it first, so the UI refreshes with `CONFLICT`. Kitchen: `placed → preparing → ready`, `cancelled` with a reason from any non-terminal state. Guest: cancel while `placed` only.
- **Delivery and billing** (`kot.deliver`) in one transaction:
  1. lock the order `FOR UPDATE`, require `ready`, set `delivered`;
  2. group the items by their charge-code snapshot and post one charge per group through `folio.postRestaurantCharges` (new, like `postRoomNight`): aimed at the reservation's window 1, routing rules apply, taxes from the charge code, `quantity 1`, `unit_amount` = Σ quantity × unit price, description `KOT <no> · <charge code name>`, `source = restaurant`, `source_ref = kot:<order>:<charge_code>`;
  3. set each item's `posting_id`; audit.
  A second delivery finds the order `delivered` and does nothing; a duplicate posting would hit the source unique index anyway. While the business day is `auditing`, the posting trigger refuses with `SF002` → `CONFLICT` and the whole delivery rolls back, so the waiter retries after the audit. Postings use the business date at delivery, which can be the day after the KOT's date.
- **Guards elsewhere:** check-out is refused while the stay has orders that are not `delivered` or `cancelled` (the check-out page lists them). Night audit gains the pre-check "open kitchen orders" (FR-14.1): acknowledging one carries it over to the next day. Room moves don't affect orders, which belong to the reservation.

### 7.5 OTA channel sync (Units 9.1–9.5 built; ADR-030)

*Status: design, built unit by unit. Each P9 unit replaces the part it builds with an "As built" note, and adds its tables to §6.3 and its topics and queues to §8.1.*

*As built (Unit 9.1):*
- **Partner: Channex** (ADR-030). `features/channels/providers`: the `ChannelProvider` type (connection check and catalogue read for now; ARI and bookings extend it in 9.3–9.4), the Channex adapter (API v1, `user-api-key` header, `staging.channex.io` in test mode and `app.channex.io` live, JSON:API, `filter[property_id]` and pages of 100) and the `fake` adapter (fixed catalogue; partner property IDs `fake-unauthorized`, `fake-not-found` and `fake-unavailable` fail on purpose). Partner failures are a `ChannelError` with a reason: `unauthorized` (401/403), `not_found` (404), `rate_limited` (429), `rejected` (other 4xx), `unavailable` (5xx, network, timeout, unreadable body).
- **Connecting** (`channel.connect`, idempotent) checks the key and the partner property with the partner *before* saving, inside the action's transaction (15 s timeout), so nothing is stored that the partner refused. A refusal is a `VALIDATION_ERROR` on the field it concerns (`apiKey` or `partnerPropertyId`); `unavailable` and `rate_limited` are a `CONFLICT`. A partner property in another currency is refused (`currency_mismatch`). The key is encrypted as a `property_secret` bound to the property, never returned, and never audited (`keyReplaced` only). Saving again changes the same live connection; a blank key keeps the stored one. A new connection is `draft`: it becomes `active` when mapping exists (9.2).
- **Checking again** (`channel.test`) records the outcome instead of throwing: `last_checked_at`, `last_ok_at` or `last_error`. An `active` connection the partner refuses becomes `error`, and goes back to `active` when a check succeeds.
- **Disconnecting** (`channel.disconnect`) sets `disconnected`, deletes the key and keeps the row.
- **UI:** Settings → Channels (`/dashboard/[slug]/settings/channels`), a card per connection with status, mode, partner property, last check and actions, and side sheets to connect or edit and to confirm a disconnect. The fake channel is offered only outside production.

*As built (Unit 9.2):*
- **Catalogue.** `channel.refresh_catalog` reads the partner's rooms and rates (`listCatalog`, a short read inside the action, like the connection check) and keeps them on the connection. A partner failure is a `CONFLICT` with the reason on `catalog`, and the stored catalogue stays.
- **Mapping.** `channel.save_mapping` takes the whole table: each channel room → a room type or not sold; each channel rate → a rate plan or not sold, the occupancy its price is for, a signed markup and whether it is sold. `mappingProblems` (pure, `model.ts`) refuses, per row: a code not in the catalogue, an inactive room type or plan, one room type sold as two channel rooms (its rooms would be offered twice), a rate of an unmapped channel room, a derived plan whose parent chain is not active (`parent_not_pushable`), a channel rate in another currency, and an occupancy the channel rate doesn't price or the room type doesn't take. One plan per channel rate is the shape of the input and a unique index.
- **Drift.** Saving replaces only rows whose codes are in the current catalogue. A row whose code left the catalogue stays, shown as broken on the card and in the sheet, and is never synced; mapping its room type to another channel room replaces it.
- **Price.** `channelPrice(stayflo, markupBps)` = the StayFlo nightly price + `percentOf` the markup (rounded half away from zero), never below one minor unit. Unit 9.3 applies it at push time; no second rate grid is stored.
- **Starting and pausing.** `channel.set_status` starts syncing (`draft`/`paused` → `active`) only with at least one sold rate still in the catalogue, and not from `error` (check the connection first); pauses `active` or `error`. A syncing connection can't save a mapping with no sold rate. Until Unit 9.3 nothing is pushed: `active` only marks the connection for the push.
- **UI:** "Map rooms and rates" opens a wide side sheet: a table grouped by channel room, selects for room type and plan, guests, markup in percent and a Sell box; problems show on their row; broken mappings are listed below. The card shows mapped rates out of the channel's and the number broken, and a Start/Pause button.

*As built (Unit 9.3):* the outbound diagram below is as built, with these specifics.
- **Change capture.** `ari.changed {propertyId, roomTypeId?, ratePlanId?, from, to, availabilityOnly?}` (inclusive nights) is emitted in the business transaction by: reservation create, change (dates, type, cancel, no-show: `adjustInventory`), room blocks, inventory materialization and physical recount, room type (de)activation, the rate grid, restrictions, and rate plan edits and (de)activation. `availabilityOnly` (bookings, blocks) marks only the room rows, so a booking never re-sends prices. The handler (`captureChange`) marks every mapped pair the change can touch, for each `active` or `error` connection; a plan filter also matches the plans derived from it.
- **Debounce.** Marking queues `channel.push` with dedupe key `<connection>:<10-second bucket>` and a 10 s delay: at most six pushes a minute per connection, each at most two partner calls (availability, restrictions), under Channex's limit of 10 calls a minute per endpoint. A push that leaves rows (more than 20,000 dirty) queues the next. `channel.sweep` (every minute) queues a push for any connection with a change waiting over 30 s, a safety net.
- **The push** (`pushConnection`, in the job's tenant transaction) locks the connection row, so pushes serialize; drops past nights; reads the dirty rows; computes from `ariGrid` (`features/rates/ari.ts`); merges equal consecutive nights into date ranges; calls `pushAri`; deletes exactly the rows whose `dirty_since` is unchanged (a night changed during the push stays dirty); writes `channel_sync_log`.
- **Values.** Availability = `physical − out_of_order − sold`, at least 0, and 0 for a night without inventory or an inactive type. **The overbooking allowance is excluded**: OTAs never sell into a deliberate overbooking. Each channel rate gets a price per occupancy the partner's catalogue lists for it (else the mapping's occupancy): the derived plan price plus the base plan's extra-adult amount for guests over the base occupancy, then the markup (`channelPrice`). Restrictions are `mergeRestrictions` (strictest wins). A rate is pushed closed (stop sell, no price) when the connection is paused, the mapping is not sold, the plan or its parent is inactive, or any of its occupancies has no price. Prices are sent as stored (tax-inclusive or not per the property), as decimal strings.
- **Horizon:** 365 nights from the business date, capped by the inventory horizon.
- **Status.** Starting (`channel.set_status` → `active`), saving a mapping on a syncing connection, and `channel.resync` mark the whole horizon. Pausing marks it too, so every rate goes out closed once; while paused, changes are not captured. A check that brings an `error` connection back pushes what was waiting; disconnecting forgets it. A nightly `channel.resync_all` (20:30 UTC, 02:15 NPT) resyncs every syncing connection, spread 5 s apart, and prunes the log.
- **Failures.** `unavailable` and `rate_limited` throw: the job retries with backoff and the rows stay dirty (no log row, the transaction rolls back); a job out of attempts is a dead job (§8.2) in Sentry. `unauthorized`, `not_found` and `rejected` are logged with the reason, set the connection to `error` (a paused one stays paused) with `last_error`, and keep the rows. Items the partner refuses inside a 200 (Channex `meta.warnings`) are logged per code and night; they set an `active` connection to `error` with `last_error = rejected`, and the next clean push sets it back to `active`.
- **UI:** the card shows the last push (time and items), nights waiting, its error, the first refused items with the partner's reason, and "Send everything again" (`channel.resync`).

*As built (Unit 9.5):* health, alerts and reports. Deviations from the plan, with why:
- **Health is read, not stored.** Each connection card shows the last push without an error (from `channel_sync_log`), the last booking read (`bookings_pulled_at`), items refused and pushes failed in the last 24 hours, and OTA bookings waiting. The refusal count opens the sync log (the latest 50 pushes) in a side sheet filtered to problems; the waiting count links to the queue.
- **`error_since` is kept by a trigger.** `channel_connection.error_since` is set by a `BEFORE INSERT OR UPDATE OF status` trigger when the status enters `error`, kept while it stays there, and cleared otherwise (CHECK: set exactly in `error`). Every path that sets the status agrees without code in each.
- **Alerts are computed, not stored.** `channelAlerts(tx, now)` finds connections in `error` for 15 minutes and bookings in `needs_attention` for 30 (the thresholds live in `service/health.ts`, the clock is a parameter). The front desk banner shows them to `channel.manage` holders; `/admin` lists them across tenants. `channel.alerts` (every 5 minutes, platform) emits one `notification` per alert, deduplicated on `(connection, error_since)` or the booking, so a channel that recovers and fails again alerts again. The `notification` handler emails the property's general managers (Unit 10.3, §7.6).
- **`reservation.channel`** holds the OTA's name (set by the booking apply, backfilled by migration), so the tape chart and reports read it without joining the channels tables. The tape chart and its list view show it as a badge with the OTA's code, and filter by `?source=` (non-matching bars are faded on the chart, so a room never looks free, and hidden in the list).
- **Production by channel** counts the room nights of non-cancelled, non-no-show reservations on the stay dates in range, by source and OTA. Commission is the latest revision's, shared over the booking's reservations and nights in proportion to their price (half-up), so a range that cuts a stay gets its share.
- **Channel reconciliation** compares each OTA booking arriving in the range, as its latest readable revision states it, with the reservations linked to it. Flags: `missing` (StayFlo holds nothing), `cancelled_in_stayflo`, `cancelled_on_ota`, `price_difference` (the OTA's amount against the live reservations' nights), `ok`, and `not_from_channel` (an OTA-sourced reservation no channel sent). Mismatches first. Both reports export through `report.export` like the others.
- **A dev-only simulate action** (`channel.simulate_booking`, fake provider and non-production only) places a booking on the fake channel and pulls it in the same action, because the fake channel's memory isn't shared between the app and the worker.

*As built (Unit 9.4):* the inbound diagram below is as built. Deviations from the plan, with why:
- **The webhook only wakes the pull.** Channex's booking webhook carries IDs only (`send_data: false`), and the unacknowledged feed (`/booking_revisions/feed`) is the source of truth. `/api/webhooks/channels/[provider]?o=<org>&c=<connection>` checks a per-connection secret, sent back by Channex as the custom header `x-stayflo-webhook-secret` (compared in constant time), and queues `channel.pull` (dedupe per 5 s). A forged call can at most cause a pull. HMAC signing would need one account-level key, so it isn't used. The tenant comes from the URL and is proven by the secret, so intake runs in `withTenant` and **no `withSystem()` exception is needed**. The secret is a `property_secret` (`<provider>.webhook`, encryption context bound to the connection), registered (`POST /webhooks`) when a connection starts syncing; registration is best effort.
- **Polling, not a cursor.** `channel.pull_all` (every 2 minutes) queues `channel.pull` for each receiving connection (`active`, `paused`, `error`): the feed returns every revision not yet acknowledged, so no cursor is kept. Up to 5 pages of 100 a pull.
- **Acknowledged once stored, not once applied.** Channex removes the guest's contact details after an ack, and the stored, encrypted copy is what StayFlo applies from, so `channel.ack` acknowledges right after the insert commits. A revision that can't be booked is still received: the hotel resolves it.
- **The latest revision states the booking.** `channel.apply` locks the connection, takes the oldest `received` revision (by the partner's `inserted_at`), first marks older waiting revisions of the same booking `superseded`, and applies the whole booking state in a savepoint: a cancellation cancels its live reservations; otherwise rooms no longer in the booking are cancelled, rooms already linked are modified (dates, type, occupancy and the OTA's nightly prices), and new rooms are created and linked in `channel_booking_room`. Out-of-order or repeated revisions converge on the same result. Then it queues the next.
- **Rules kept and relaxed.** Capacity (the `room_type_inventory` CHECK, stop-sell inventory) and occupancy are enforced; rate restrictions (min stay, CTA/CTD, closed plan dates) are **not**, because the OTA already sold the stay under the restrictions it was sent. The audit records `restrictionsIgnored`. Nightly prices are the OTA's (a rate override, reason "OTA price"); a room without nightly prices spreads its total, the remainder on night 1.
- **Refused → `needs_attention`, nothing taken.** Reasons: `sold_out`, `unmapped_room`, `unmapped_rate`, `occupancy`, `plan_unavailable`, `room_type_unavailable`, `arrival_passed`, `beyond_horizon`, `in_house` (a cancel or change after check-in), `not_confirmed`, `no_rooms`, `currency_mismatch`, `unreadable`. The savepoint rolls back, so no guest, reservation or inventory is left behind.
- **Staff resolve** (`/dashboard/[slug]/channel-bookings`, side sheet per booking): *try again* (`channel_booking.retry`, reservation.create), *book as* another room type and plan at the OTA's price (`channel_booking.book_as`, reservation.create; not a re-quote: the guest paid the OTA's price), *overbook* (`channel_booking.overbook`, the new `reservation.overbook`): `makeRoomFor` raises `overbook_allowance` just enough for the nights short, audited as `inventory.overbook` with the reason, then books; *decline* (`channel_booking.reject`, reservation.cancel, with a reason; staff contact the OTA). The guest's contact shows only through `channel_booking.reveal` (guest.pii.read, audited). The front desk shows a banner with the count; the nav has "OTA bookings".
- **Guests:** the guest of an earlier revision, else a match on email or normalized phone in the group, else a new guest ("Booked on <OTA>").
- **Money:** `payment_collect = ota` (prepaid) → guarantee `company`, folio window 2 with the OTA as company payee and a routing rule sending the room category there; else guarantee `card` when the OTA passed a card, else `none`. Only the card type and last 4 are kept (the partner's masked number); no token is stored. Commission is kept on `channel_booking`. Cancellations waive the property's fee (the OTA collects its own).
- **Acting as the system.** Jobs build a `TenantContext` (`systemContext`) with the org-admin role and the property's business date; audits are `actor_type system`. A staff resolve runs as that staff member.
- **Reservation page:** a reservation booked through a channel shows "Booked on <OTA>" with the OTA's code and every revision with its outcome. The original payload isn't shown there; the guest's contact is on the guest record.

StayFlo talks to OTAs (Booking.com, Expedia, Agoda and others) through **one channel-manager aggregator** behind a `ChannelProvider` interface (ADR-030), the way payments sit behind `PaymentProvider` (ADR-012). There are two directions:

- **Out:** availability, rates and restrictions (ARI) go from StayFlo to the partner, which fans them out to the OTAs.
- **In:** new, modified and cancelled bookings come from the partner into StayFlo.

Four rules from the rest of this document constrain the design. ARI sync must not weaken any of them.

| Rule | What it means for channel sync |
|---|---|
| Inventory is guaranteed by the DB (§6.4, ADR-005) | An OTA booking goes through the same reservation service as a staff booking. It never bypasses the capacity CHECK or the room EXCLUDE. A booking that doesn't fit is **held for a person**, not forced in. |
| Async work only through the outbox (§8) | No feature calls the partner. Services emit `ari.changed` in their transaction; the worker pushes. |
| Handlers are idempotent (`job_run`) | Pushes are keyed by dirty rows; incoming bookings by `(connection, channel_booking_id, revision)`. |
| Tenant from a trusted source (§3.1) | The webhook's tenant comes from the connection it is addressed to and a signature under that connection's secret, never from the payload. |

#### Outbound: ARI push

```mermaid
sequenceDiagram
  autonumber
  participant S as Domain service<br/>(booking, rates, inventory)
  participant DB as Postgres
  participant W as Worker (channels queue)
  participant CM as Channel manager partner

  S->>DB: business change + emit ari.changed {property, type?, plan?, from, to}
  Note over S,DB: Same transaction: a rollback emits nothing
  W->>DB: handler: upsert channel_ari_dirty per active connection, per (type, plan, date)
  W->>W: schedule channel.push for the connection (debounce 10 s, one at a time)
  W->>DB: read dirty rows, then compute current values:<br/>sellable count, price per mapped plan + markup, restrictions
  W->>CM: pushAri(batch), within the provider's rate limit
  CM-->>W: per-item accepted / rejected
  W->>DB: delete pushed rows whose dirty_since is unchanged, write channel_sync_log
```

- **Events say *what* changed, never the new value.** The push recomputes from the database at push time, so an out-of-order or duplicated event can't send a stale number. This is the property that makes coalescing safe.
- **Coalescing:** 50 edits to one date make one pushed item. A row dirtied again during a push keeps its newer `dirty_since` and is pushed next time.
- **Availability** is the type's sellable count from `room_type_inventory` (physical − sold − blocked, *without* the allowance: as built 9.3), shared across channels. Per-channel allotments are not planned.
- **Closed** is pushed for a paused connection, an inactive plan, or a stop-sell date.
- **Repair:** `channel.resync` (an action, and a nightly job) marks the whole horizon dirty.
- **Failures:** transient errors retry with backoff. A rejected item is logged with the partner's reason and sets the connection to `error`. A permanent job failure goes to the dead-job list (§8.2) and Sentry.

#### Inbound: booking pull

```mermaid
sequenceDiagram
  autonumber
  participant CM as Channel manager partner
  participant WH as /api/webhooks/channels/[provider]
  participant DB as Postgres
  participant W as Worker (channels queue)
  participant R as Reservation service

  CM->>WH: booking webhook (IDs only, secret header)
  WH->>WH: compare the connection's secret (else 401)
  WH->>DB: emit channel.pull (dedupe per 5 s)
  WH-->>CM: 200 at once
  Note over W: channel.pull_all every 2 minutes queues the same pull
  W->>CM: channel.pull: fetchBookings (unacknowledged feed)
  W->>DB: insert channel_booking (payload encrypted) ON CONFLICT DO NOTHING + emit channel.ack, channel.apply
  W->>CM: channel.ack: ackBooking per stored revision
  W->>DB: channel.apply: lock connection, oldest received revision, supersede older ones
  W->>R: savepoint: new / modify / cancel through the existing services (system actor)
  alt fits
    R->>DB: reservation(s) (source ota, channel_ref), inventory taken, audit
  else refused
    W->>DB: status needs_attention + reason; savepoint rolled back, nothing taken
  end
```

- **Exactly once:** `channel_booking` is unique on `(connection_id, revision_id)`; the webhook and the poll pull the same feed, so a revision is stored once, and applying the same booking state twice changes nothing.
- **In order:** one connection applies one revision at a time (the connection row lock), oldest first by the partner's time; older waiting revisions of a booking are superseded by the newer.
- **Prices:** the OTA's nightly prices are kept, recorded as a rate override with reason "OTA price".
- **Cancellation fees** come from the OTA, not the property's policy, because the OTA collects them.

**Never oversell: the "needs attention" queue.** OTAs treat a confirmed booking as final, and most don't let a hotel decline through the API. StayFlo still never forces it past the database:

- The booking is stored with status `needs_attention` and a reason. Staff see it on the front-desk dashboard and in a "Channel bookings" queue.
- Staff resolve it by:
  - booking another room type (re-quote);
  - **overbooking deliberately:** permission `reservation.overbook` raises the allowance for those nights through the inventory service (so the capacity CHECK still holds), audited with a reason, then books;
  - or rejecting it, with a prompt to contact the OTA.
- Alerts fire when a booking waits more than 30 minutes (Unit 9.5, built: computed by `channelAlerts`, see "As built (Unit 9.5)").

**Payments and PCI.** Prepaid (OTA-collected) stays are billed to the OTA as a company payee and settle in the city ledger (Unit 11.3). Hotel-collect stays may carry a card from the partner; Channex shows card data only through its PCI-certified hosts. StayFlo keeps only the card type and the last 4 digits, never a card number or token, which keeps StayFlo out of PCI card-data scope.

**Webhook tenant resolution (decided in Unit 9.4).** Channex allows a webhook per property, so each connection gets its own URL carrying the org and connection IDs, checked under that connection's secret: intake runs in `withTenant` like everything else, and there is no `withSystem()` exception.

### 7.6 Hotel website: content, templates, public serving, online booking and custom domains (Units 10.1–10.4 built)

**Content model.** `website.content` is JSON with a `version` (now 1) and eight sections: `hero`, `about`, `rooms` (room type IDs in order, each with a description and photo), `gallery`, `amenities` (a fixed list of 18 keys, translated), `policies`, `contact` and `seo`. Every text is `{en, ne}`, and the templates fall back to the other language when one is empty. `features/website/content.ts` holds the Zod schema (`WebsiteContentSchema`, `SECTION_SCHEMAS`) and the upgrade chain: `migrateContent(raw)` walks `CONTENT_MIGRATIONS` from the stored version to `CONTENT_VERSION`, refusing a missing, unknown or newer version (`ContentVersionError`), and `upgradeContent` parses the result. Every read upgrades, so old rows never need a data migration; a schema change adds a step and bumps the version.

**Draft and published copy.** Staff edit the draft one section at a time (`website.save`, which checks that its photos and room types belong to the property and returns the normalised section). `website.publish` copies template and content to the `published_*` columns in the same row, under `FOR UPDATE`, and refuses (`CONFLICT`) when the draft's `updated_at` differs from the one the editor loaded. Until the next publish, guests see the frozen copy. `website.unpublish` hides the site and keeps the copy. Every action is audited, with the section's before and after.

**Rendering.** `SiteRenderer` picks `ClassicTemplate`, `HorizonTemplate` or `CourtyardTemplate`. Each is a server component that renders only from `SiteData`: the content, the property's name, address and check-in and check-out times, the live room types (`siteRooms`: the chosen ones in order, skipping inactive ones; none chosen means every active type), the photo sizes and the branding colour. A section with no content is left out, so an empty draft still renders a whole site (name, rooms, visit block). Display fonts and tokens: DESIGN.md "Hotel Site Templates".

**Photos.** The editor asks `requestWebsitePhotoUpload` for a presigned PUT (`website_upload`: JPEG, PNG or WebP, ≤ 15 MB, a key under the org's prefix), uploads, then calls `website.media.add`. The service reads the object, checks its type from its bytes (`src/utils/sniffImage.ts`), and has `sharp` (input capped at 60 MP) rotate it by its EXIF orientation and write 2400px and 1200px WebP copies with all metadata stripped. It refuses a photo under 640px on its long edge, stores both copies (`website_image`, ≤ 3 MB each), inserts the row, then deletes the original. `website.media.remove` refuses a photo the draft or published copy uses.

**Preview.** `/[locale]/site-preview/[propertySlug]` (protected by Clerk, `noindex`, disallowed in robots) shows the draft, or the published copy with `?view=published`, to holders of `property.settings.manage`. Its photos come from `…/photo/[mediaId]/[large|small]`, a route that checks the same permission and streams the WebP with `private, immutable` caching, `nosniff` and a locked-down CSP. Its availability page, `…/availability`, runs the same search with no rate limit.

**As built (Unit 10.2): public serving.** ADR-031.
- **Address.** `website.slug` is the site's address, global across tenants (`website_slug_unique`), 3–40 characters of `a-z 0-9 -` with no leading, trailing or doubled hyphen (`website_slug_format`, mirrored by `isSiteSlug` in `src/libs/SiteHost.ts`, which also refuses reserved words). `website_published_needs_slug` makes an address a condition of publishing; `publishWebsite` says so first with `fieldErrors.slug = ['required']`. `website.set_address` sets it (audited, before and after); `translatePgError` turns the unique violation into `CONFLICT` with `fieldErrors.slug = ['taken']`, because under RLS a tenant can't see another tenant's addresses to check first.
- **Host routing.** `src/proxy.ts` asks `routeRequestHost` (`src/libs/SiteHostConfig.ts`, from `SITE_DOMAIN`, `NEXT_PUBLIC_APP_URL` and the locales) before Clerk and next-intl. The pure `routeHost` returns `app` (the bare domain, `www.`, `app.`, the app URL's host, and localhost on any port), a `site` (exactly one valid label under `SITE_DOMAIN`, port included, rewritten to `/{locale}/s/{slug}{path}` with the locale taken from the path, `en` by default) or `not_found` (`/s/…` on an app host, a bad label under `SITE_DOMAIN`, an IP address or anything that isn't a hostname), which answers a plain 404. *Unit 10.4:* any other well-formed hostname is a `domain` route, rewritten to `/{locale}/s/{hostname}{path}`; the page answers 404 unless a published site has that domain active. Without `SITE_DOMAIN`, every host is the app and the site pages 404.
- **Resolving a site.** `resolveSite(slug)` calls `stayflo_resolve_site(p_slug)` in `withAnonymous`. The function is `SECURITY DEFINER`, `STABLE`, with `search_path = public`; it returns `(org_id, property_id)` only for a published site at an active property of an organization whose status isn't `deleted`, and only `stayflo_app` may execute it. `getPublicSite` (React `cache`d per request) then reads the published copy, the property's currency, business date and country, and the live rooms in `withTenant({orgId, propertyId})`, so RLS still bounds every read. The anonymous role itself sees no tenant rows.
- **Pages** (`src/app/[locale]/(site)/s/[site]/`). `page.tsx` renders the published copy with `SiteRenderer` and a `Hotel` JSON-LD script. `availability/page.tsx` reads the GET form (`readSiteSearch`: valid stay or `null`, defaulting to one night from the business date for two adults), checks the rate limit, then calls `searchSiteAvailability(quoteScope, search)`, which is `availabilityIn(tx, scope, search, undefined, { onlineOnly: true })`: the staff search's own code path, filtered to `rate_plan.bookable_online` after the parent-active check. It adds an `Offer` JSON-LD per sellable room and plan. `photo/[mediaId]/[size]/route.ts` serves only media the published copy uses (`public, max-age=31536000, immutable`, `nosniff`, a locked-down CSP).
- **SEO.** `siteMetadata` sets an absolute title and description from the SEO section (else the hotel's name), the canonical URL and `en`/`ne`/`x-default` alternates on the site's origin (`siteOrigin`: `https://{slug}.{SITE_DOMAIN}`, `http` for localhost), OpenGraph and Twitter cards with the hero (else first gallery) photo, and `noindex` on a searched availability page. `robots.ts` and `sitemap.ts` read the host: a site gets its own robots (disallowing `/availability?`) and a sitemap of its two pages in both languages, `lastModified` from `published_at`; the app keeps its own (`src/utils/seoRoutes.ts`). JSON-LD is escaped by `jsonLdScript`.
- **Rate limit.** `rateLimit(rule, id)` in `src/server/rateLimit.ts`: a fixed window (`INCR` plus `EXPIRE … NX` in one `MULTI`, key `rl:{rule}:{id}:{window}`) on the app's Redis connection, held on `globalThis` with no offline queue and 500 ms timeouts. The site search allows 20 a minute per client; the client is the first `x-forwarded-for` address (else `x-real-ip`), HMAC-hashed so no address is stored. It fails open: a Redis error logs a warning and allows the request.

**As built (Unit 10.3): online booking, payment and guest emails.** FR-22.3, ADR-032.
- **Feature.** `features/booking` owns the flow: `model.ts` (`CheckoutInput`, `HOLD_MINUTES = 15`), `link.ts`, `context.ts`, `service/{checkout,settle,manage}.ts`, `queries.ts`, `guest-actions.ts`, `jobs.ts`, `emails.ts` and the site components (`CheckoutForm`, `BookingActions`, `StaySummary`). The checkout form is a client component, so `booking/model.ts` defines the stay's schema itself (`MAX_WEB_NIGHTS` mirrors the rates search's 30, not exported) rather than importing the server-only rates index; checkout prices the stay again on the server. A new entry file, `features/website/server.ts` (`resolveSite`, app only), keeps the worker's bundle clean. `features/website/index.ts` exports only the pure content model, which the worker uses for the hotel's reply-to address.
- **Checkout** (`/book` on the site, `website_booking.checkout`, a `guestAction` with an idempotency key). The token is the site's address: `resolveSite`, then a Redis rate limit (`site-checkout`, 10 per 10 minutes per hashed client). The handler acts as `propertyActor(tx, scope, 'guest')`: a `TenantContext` with user `guest:web`, `org:member` and no role, so `can()` refuses everything and every audit row is actor `guest`. It checks the payment option (`paymentOptions`: `onlineGateways(tx, scope, currency)`, i.e. enabled gateways with stored secrets and a keyring that take the currency, plus `website.pay_at_hotel`), re-prices with `availabilityIn(…, {onlineOnly: true})` for the one room type and plan, then finds the guest (same email and last name in the group) or creates one through `createGuest`. It books through `createReservation` (`source = direct`, `guarantee = none`). Rooms are sold and `ari.changed` is emitted at this point, so the OTAs see the hold at once.
- **Hold.** Paying online, `markWebsiteBooking` sets `reservation.hold_expires_at = now + 15 min` and `contact_language`, `booking.hold_expired` is emitted with `delayMs` 15 minutes, and `requestPayment` (the folio's window 1, the quote's `totalMinor`, taxes included) opens the gateway. Its `returnUrl` is the booking's own page on the site; the gateway's callback is still `/api/webhooks/<provider>` on the app origin (`/api/*` isn't rewritten on site hosts). Paying at the hotel confirms at once (no hold) and queues the confirmation email. CHECK `reservation_hold`: only a `direct` reservation that is `confirmed` or `cancelled` may carry a hold time.
- **Payment.** The Khalti callback settles the intent and, for an intent with a `return_url`, calls `onPaymentSettled` in the same transaction, then redirects to that stored URL with `?payment=<status>` (never a URL from the request). `finish()` also emits `payment.settled` (deduplicated on the intent) for every gateway, so a Fonepay notification or the poll job reaches the same handler. `onPaymentSettled`: a paid intent calls `confirmHold` (hold cleared, `guarantee = deposit`, version +1, audited `reservation.hold_confirm`, confirmation email queued). If the hold was already released (`cancel_reason = HOLD_RELEASED`), `rebookReleasedHold` sells the same nights again in a savepoint; a sold-out refusal (`NO_AVAILABILITY` via `translatePgError`) or a booking the guest cancelled emits `booking.refund` instead. A failed or expired payment changes nothing: the guest may pay again (`website_booking.pay`) until the hold ends.
- **Hold expiry** (`booking.hold_expired`). Not yet due: re-emitted for the remaining time. Due: `checkBookingPayments` asks the gateway about every pending intent first; paid, it confirms, else `releaseHold` cancels with the fee waived as the system actor (`cancelReservation` emits `ari.changed`, so the room goes back on sale everywhere). The hold time stays on the row as the mark of a released hold.
- **Refunds** (`booking.refund`, reason `guest_cancelled` or `hold_lost`). `refundBooking` pays back the net gateway payments minus what the booking owes (the cancellation fee once cancelled, else the stay's total via `stayTotalIn`), newest payment first, each through `refundViaGateway` in a savepoint. An unreachable gateway throws (the job retries); a gateway that can't or won't refund emits a `notification` (`booking_payment_unmatched` / `booking_refund_due`) to the general managers. Run twice, it finds nothing left to refund.
- **The booking's page** (`/booking/<token>` on the site, `noindex`, `no-referrer`, dynamic). The token is `<reservation>_<key version>_<mac>`: HMAC-SHA256 under a key derived from `ENCRYPTION_KEY` (`stayflo.booking-link.v1`) over `org|property|reservation`, checked in constant time, valid through one key rotation. It has no dots, because the proxy's matcher skips file-like paths. `bookingViewIn` shows status (`held`, `confirmed`, `released`, `cancelled`, …), totals, what was paid online, the policy in one sentence (free until, then the fee) and an open payment (link or Fonepay QR). Guest actions on it (`website_booking.cancel`, `.pay`, `.check_payment`; token `<address>/<link>`, `site-booking` limit 30 per 10 minutes): cancel follows the plan's policy (`cancelReservation` with the guest context, fee not waived; before arrival only, with optimistic `version`). A held booking is released for free, with the guest's reason, so a late payment is refunded rather than re-booked. A paid one emits `booking.refund`.
- **Emails** (`notification.email`, ADR-032). Queued in the business transaction by `queueBookingEmail` (dedupe key `kind:reservation:event`): confirmed (`confirmHold`, rebook, pay at hotel), modified (`modifyReservation`, event `v<version>`) and cancelled (`endReservation`). Only for website bookings (`source = direct` with `contact_language`), never while held. The worker's `sendBookingEmail` skips a key already in `email_log`, reads `bookingEmailIn` (the guest's page view, the hotel's contact email as reply-to, the link on `{slug}.SITE_DOMAIN` from WorkerEnv), renders `renderBookingEmail` with the `BookingEmail` namespace of the guest's locale JSON (en/ne), sends with the idempotency key `org:key`, and records `email_log`. A confirmation overtaken by a cancellation is skipped. `notify` now emails each active general manager of the property who has an email (`StaffAlertEmail`, English), once per notification and person.
- **Fake gateway.** Provider `fake` (enum value added) exists only with `PAYMENTS_FAKE=1` (`src/libs/FakePaymentsEnv.ts`, in Env and WorkerEnv). It is an in-process "bank" with a page at `/api/payments/fake/<ref>` (Pay or Cancel, 404 without the flag) that returns through the Khalti callback. It books as ledger method `other`. It is for development and the e2e test only; never set the flag in production.
- **Editor.** Settings → Website gains "Online booking" (`website.set_booking`, `property.settings.manage`, audited): the gateways ready for the property's currency (link to Payment gateways) and the pay-at-hotel switch, applied at once, outside the draft. The dates-and-prices page shows **Book** (to `/book?room&plan&arrival&departure&adults&children`) when `siteTakesBookings` (a payment option and the keyring); otherwise it keeps the phone or email action.

**As built (Unit 10.4): custom domains.** FR-22.4, ADR-033.
- **Model.** `website_domain` (one per property; table above). `features/website/domain.ts` is pure, shared by the editor and the service: `ownershipRecord` (`_stayflo.<hostname>` TXT `stayflo-verify=<token>`), `routingRecords` (an A record at a root name, else a CNAME; the root guessed from a short list of two-part suffixes such as `com.np` and `co.in` until the provider names it), `domainInput` (built per installation: `normalizeHostname` reads a pasted URL, `isCustomDomain` refuses StayFlo's own names, private top-level names, IP addresses, and `.test`/`.example` unless the hosting is fake) and `nextCheckDelayMs`.
- **Actions** (`property.settings.manage`, audited): `website.domain.add` (normalise and check the name, refuse a second domain (`exists`) or a name active on another site (`taken`, via `stayflo_domain_claims`), insert `pending` with a 72-hour window, queue the first check), `website.domain.check` (a failed or pending domain gets a fresh window and a new check chain; an active one is a `CONFLICT`), `website.domain.remove` (delete the row, so the name stops serving in that commit, and queue `website_domain.release`). They don't call the provider: everything external is in the worker.
- **The check** (`website_domain.check {propertyId, domainId, seq}`, tenant job, `runDomainCheck` under the row lock). A job whose `seq` isn't the row's `check_seq`, or a row no longer `pending`, stops (`stale`): "check now" retires the old chain by bumping `check_seq`. Order: (1) ownership through the `OwnershipCheck` (`dnsOwnership`: `resolveTxt`, a record's strings joined); (2) `stayflo_domain_claims`: active on another site means `failed/taken`; (3) the provider's `addDomain` (skipped once `provider_added`), then `domainState`. Ready: `active`, `verified_at`, audited `website.domain.activate` as the system. Not yet: `ownership_ok`, `routing_ok` and `provider_records` recorded and the next check queued (every minute ×10, every 5 minutes for the next hour, then every 15), or past `check_deadline`, `failed` with the step that was missing (`ownership_not_found`, `dns_not_pointing`), audited `website.domain.fail`. A provider `taken` or `rejected` fails at once; `unavailable` or `unauthorized` throws, so the job retries (and ends as a dead job if the installation is misconfigured).
- **Release** (`website_domain.release {propertyId, hostname}`). Removes the name from the hosting project unless another claim, in any tenant, is active on it or recorded adding it. Queued on every removal, since a check may have added the name and then failed to commit.
- **Hosting seam** (`features/website/hosting`): `HostingProvider` `{addDomain, domainState, removeDomain}` with `HostingError` reasons. `vercel(config, http)`: `POST /v10/projects/{id}/domains`; a 409 is success when `GET /v9/projects/{id}/domains/{name}` finds it on our project, else `taken`; `domainState` calls `POST …/verify` when unverified (a 400 just means "not yet") and `GET /v6/domains/{name}/config?projectIdOrName=`; records: the rank-1 recommended A or CNAME when `misconfigured`, plus Vercel's own verification records when unverified. Bearer token, `teamId` when set. `fakeHosting` and `fakeOwnership` are stateless, so the app and the worker agree; first labels `no-txt`, `no-dns`, `taken`, `refused` fail on purpose. `DOMAIN_HOSTING` (`HostingEnv.ts`, in Env and WorkerEnv) picks one; `fake` is ignored in production; the worker reads `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`.
- **Serving.** `resolveSite(key)` takes the `[site]` segment: a site address (no dot) through `stayflo_resolve_site`, a hostname through `stayflo_resolve_site_domain` (active domain, published site with an address, active property, live group). Both now return `(org_id, property_id, slug, domain)` (migration `0104` replaces the 10.2 function), so `getPublicSite` knows the canonical address. `publicOrigin` is the domain once connected (`https://`, or `http://` with the dev port when `SITE_DOMAIN` is localhost), else the subdomain; canonical and language links, OpenGraph, the sitemap, robots, the checkout's return URL and the booking emails' link all use it.
- **Canonical redirect.** On a site rewrite the proxy sets `x-stayflo-site-path` (the guest's path and query, always overwritten; used only when it starts with a single `/`). `loadPublicSite`, reached by the subdomain for a site with an active domain, answers 308 to the same path on the domain. The sitemap on such a subdomain is empty; its robots point at the domain's sitemap.
- **Editor.** Settings → Website gains "Custom domain" (its own buttons, no save bar): add (field errors `invalid`, `taken`, `exists`), the status badge, the records to set (ownership first, then the provider's) with copy buttons and what the last check found, "Check now", and remove with an inline confirmation. While pending, the page refreshes every 20 seconds.
- **Not built:** emailing the general managers when a domain connects or fails (the editor shows it); a `www` and root redirect pair (one hostname per site); rechecking active domains (a domain whose DNS later moves away stops reaching us, and the subdomain keeps redirecting until the domain is removed).

### 7.7 IRD CBMS real-time sync (Nepal; Unit 11.1 built; ADR-034)

- **What is sent.** Every invoice and credit note of a property whose country is Nepal (`marketOf = NP`). India and other markets never sync. `queueCbms`, called by `issueInvoice` and `issueCreditNote` in their transaction, inserts the `cbms_sync` row (`pending`, `seq` 1) and emits `invoice.issued` or `credit_note.issued`. Documents issued before Unit 11.1 have no row and are not sent.
- **The job** (`runCbmsSync`, tenant, under the row's lock). It stops on a row that is `synced` or `failed`, or whose `seq` isn't the job's (a newer chain exists). A credit note waits (`waiting_for_invoice`) while its invoice's row is `pending`; an invoice with no row or a failed one doesn't hold it back (CBMS answers for itself). Then it needs the property's login (`property_secret` `cbms.credentials`, a JSON `{username, password}` encrypted under ADR-022's keyring) and the seller's PAN on the invoice, else it fails at once (`not_configured`, `no_seller_pan`). It builds the request (`cbms/payload.ts`, pure) and posts it (`cbms/client.ts`).
- **Replies** (`replyCode`, `cbmsOutcome`). A bare code or JSON holding one. `200` synced; `101` on a bill synced (an earlier attempt saved it); `100` `credentials`, `104` `invalid`, `105` (and `101` on a return) `no_original`: failed, a person must act. `102`, `103`, HTTP 5xx and 429, a timeout (20 s) or a network error: another attempt, delayed 1, 2, 5, 10 and 30 minutes, then 1, 2, 4 and 8 hours, as a new `cbms.sync {propertyId, invoiceId, seq}` (dedupe `cbms:<id>:<seq>:<attempt>`); the tenth failed attempt marks it `failed` with that reason. Synced and failed are audited as the system (`invoice.cbms_synced`, `invoice.cbms_failed`).
- **The request.** `POST {CBMS_URL}/api/bill` or `/api/billreturn`, JSON: the login, `seller_pan`, `buyer_pan` (or empty), `buyer_name`, `fiscal_year` (`2083.084`), the printed number (`invoice_number`, or `credit_note_number` and `ref_invoice_number`), the BS date (`2083.08.21`), `reason_for_return`, the amounts as bare JSON numbers built from minor units without floating point (`total_sales`, `taxable_sales_vat`, `vat`, `tax_exempted_sales`; excise, HST, ESF and export sales `0`), always positive, `isrealtime` and `datetimeClient` (Kathmandu wall clock). VAT is the output layer of the invoice's taxes; a document without it is all exempt. **Unverified:** IRD's own API document wasn't available; field names, formats and codes follow the community documentation of CBMS and are confined to those two files.
- **Staff.** Settings → IRD (CBMS) (Nepal, `property.settings.manage`): the login, write-only (`cbms.login.save`; saving it sends every document not yet synced again), the counts, and the documents not in CBMS with their reason, last attempt and code, each with "Send again" (`cbms.retry`, `invoice.issue`; one document or all). Sending again starts a new chain: `seq + 1`, attempts 0, `realtime = false`. The Invoices section shows each Nepal document's state.
- **Certification pack** (Nepal-only reports, `REPORT_SPEC.market`; on the page and as CSV/XLSX exports): `sales_register` (the sales book: each invoice and credit note with its BS date, buyer PAN, total, exempt, export, taxable and VAT; credit notes negative), `materialized_view` (IRD's columns: fiscal year, bill number, customer, PAN, BS date, amount, discount, taxable, tax, total, synced with IRD, printed, active, printed time, entered by, printed by (the last print in the audit log), real time; StayFlo records no discount, payment method, VAT refund or transaction ID per bill, so those are empty), `audit_trail` (the property's audit log by its wall-clock days: time, user, actor type, action, record, outcome; never the before/after data) and `cbms_unsynced`. The page shows the first 500 rows of a report (`truncated`); exports have them all.
- **Environment** (worker only, `CbmsEnv.ts`): `CBMS_URL` (default `https://cbapi.ird.gov.np`; IRD uses one URL for its test account and live logins) and `CBMS_FAKE=1` for a fake CBMS outside production (usernames `fake-100`, `fake-104`, `fake-105` get those codes; `fake-down` never answers).
- **Not built:** sending documents issued before Unit 11.1; a split of VAT-able and exempt charges on one invoice (it counts as all taxable); alerts to general managers when a document fails (the IRD page and the report show them); duplicate protection beyond the row lock (a post IRD saved whose transaction then failed is sent again: a bill comes back `101`, a return may be recorded twice).

### 7.8 City ledger: company and OTA accounts receivable (Unit 11.3 built; ADR-035)

- **Accounts** (`company_account`, per property). A company (`kind company`) or an OTA (`kind ota`) with its tax ID, statement email, credit limit (null = none) and payment terms in days. `city_ledger.account.save` (`city_ledger.manage`) creates and edits them; a name is unique per property, case ignored (CONFLICT `name: ['taken']`); renaming one renames the payee of its open linked windows. OTA accounts are made by themselves: a prepaid OTA booking (Unit 9.4) finds or creates the account by the channel's name (`otaAccount`) and bills its prepaid window to it.
- **Billing a window** (`city_ledger.window.link`, `city_ledger.transfer` permission). Sets `folio.company_account_id`, the payee to the company and its tax ID, so invoices name the company. Null unlinks it.
- **The transfer** (`transferToCityLedger`; at check-out through `billLinkedWindows`, or now through `city_ledger.transfer`). Locks the account, then the window (a closed one too); links it; invoices what isn't invoiced yet (`invoiceWindow`); refuses nothing owed (`nothing_owed`), a switched-off account (`inactive`) and an open balance + this one over the credit limit (CONFLICT `companyAccountId: ['over_credit_limit', available]`). Then one `transfer` posting of −balance (`source city_ledger`, `source_ref` = the item) settles the window and one `ar_item` records what the account owes, due on business date + terms. Its description is whose stay it was and the invoice numbers. Check-out bills every linked window with a balance before it checks the balance (needs `city_ledger.transfer`, else FORBIDDEN `cityLedger`), so a refused transfer rolls back the check-out.
- **Journal.** The transfer is a folio posting, so night audit journals it with the day (Dr city ledger, Cr guest ledger). A payment (`city_ledger.payment`, `recordArPayment`) and a write-off (`city_ledger.write_off`, `writeOff`) are journaled when recorded (`postJournalEntry`, source `city_ledger`): Dr the method's account (cash, card clearing, bank) or the chosen expense account, Cr city ledger.
- **Payments.** A bank payment needs its reference. A payment can't be more than the account owes (`amount: ['over_balance', owed]`). It is allocated to the oldest open items first (`allocateOldestFirst`) unless the caller names items (each open, within its open amount, summing to the payment: `not_open`, `over_item`, `sum`).
- **Write-offs.** Part or all of one item, to any active expense account (`not_expense` otherwise), with a reason; the form defaults to 5200 Bad debts. Commission an OTA kept is written off to 5300 Commissions.
- **Aging** (`agingOf`, pure). Open amounts by days since the item's business date: 0–30, 31–60, 61–90, over 90. "As of" a date counts items billed by then and payments and write-offs made by then. The report `ar_aging` (asOf) gives one row per account with an open amount.
- **Statements.** `city_ledger.statement.send` (`city_ledger.manage`; CONFLICT `email: ['missing']` without a statement email) emits `city_ledger.statement {propertyId, companyAccountId, asOf, requestId}`. The worker renders `statementDocumentHtml` (open items with due date and days, aging, payments of the last 90 days), prints it to PDF (`htmlToPdf`) and sends it once (`sendEmailOnce`, dedupe `statement:<account>:<requestId>`, `email_log` kind `statement`), in English. The print view is `/dashboard/[slug]/city-ledger/[accountId]/statement` (`city_ledger.read`), in the staff member's language.
- **Staff.** Finance → City ledger: the aging strip and the accounts with what each owes and has overdue; an account page with open items (each links to its stay or house account), payments and write-offs, and side sheets for edit, payment and write-off. The reservation and house account pages show each window's billing and can bill it or move its balance now.
- **Permissions.** `city_ledger.read` (OA, GM, FOM, ACC, NA, RO), `city_ledger.transfer` (OA, GM, FOM, FD, NA), `city_ledger.manage`, `city_ledger.payment`, `city_ledger.write_off` (OA, GM, ACC; write-off is blocked while impersonating).
- **Not built:** accounts shared by a group's properties; a payment on account (credit) beyond what is owed; reversing a transfer, payment or write-off (they are append-only and have no reversal yet); a credit note on an invoice already moved to the city ledger (the item stays as billed); 5200/5300 on properties set up before Unit 11.3 (any expense account can be picked); statements in Nepali by email; interest on overdue items.


### 7.9 Multi-currency group consolidation (Unit 11.4 built; ADR-036)

- **Reporting currency** (`group_setting`, `group.settings.save`, `group.fx.manage`). Any ISO code `Intl` knows. Without a row the group reports in its oldest active property's currency.
- **Rates** (`fx_rate`). One rate per day and pair, quote per one base, 8 decimals; a day's rate for a pair replaces the one there (`fx.rate.save`), and a pair can't be stored both ways on one day (CONFLICT `baseCurrency: ['reverse_exists']`). `fx.rate.delete` removes one. Rates are reference data, so UPDATE and DELETE are allowed; reports read them when run, and nothing is stored converted.
- **Rate maths** (`rates.ts`, pure). A stored rate is a bigint scaled by 10⁸; one in use is a rational `{num, den}`. A pair is looked up directly, then inverted, then crossed through a pivot currency (NRB quotes X→NPR, so INR→USD goes INR→NPR→USD). `convertMinor` multiplies first and rounds once, half away from zero, across currencies with different minor digits. The **average** rate for a period is the mean of the days in it that have a rate (a pair with none falls back to its closing rate); the **closing** rate on a date is the latest on or before it.
- **Consolidation** (`consolidate(tx, orgId, from, to)`, read-only, `group.reports.read`):
  - Revenue (charge and tax postings by business date) and occupancy (`daily_stat`) per property at the period's average rate. Group occupancy is rooms sold ÷ rooms available; ADR and RevPAR come from the converted room revenue.
  - The trial balance on `to`: asset, liability and equity balances at the closing rate; revenue and expense lines month by month at each month's average rate. Accounts are summed across properties by code and name. The **translation difference** (credit − debit) is a signed line that balances it.
  - A property without an average or closing rate into the reporting currency is listed in `missing` and left out of every total.
- **NRB feed.** `nrbFeed(url)` reads `GET /api/forex/v1/rates?from&to&page&per_page` (20 s timeout, up to 10 pages; an HTTP error, timeout or unreadable body is `NrbUnavailable`, so the job retries). The stored rate is the mid ((buy + sell) ÷ 2 ÷ unit) as X→NPR, for the group's currencies only. An NRB rate never overwrites a manual one, and is skipped on a day that has the pair the other way round. Only dates are sent. `NRB_FOREX_URL` and `NRB_FAKE=1` (a fixed fake feed; refused in production) live in `FxEnv.ts`, worker-only.
  - `fx.nrb_fetch {from, to}` (tenant, ≤ 31 days): from `fx.nrb.fetch` (dedupe with the request id), and a 31-day backfill when `group.settings.save` switches the feed on (dedupe `nrb:backfill:<day>`).
  - `fx.nrb_all` (platform, scheduler `fx.nrb_all:daily`, 06:00 UTC, 11:45 NPT) queues the last 3 days for every group with the feed on (dedupe `nrb:<day>`).
- **Staff.** Organization → Group reports (`/dashboard/consolidation`, `group.reports.read`): a period, the missing-rate warning, revenue, occupancy and trial balance tables, each converted figure with its rate. Exchange rates (`/dashboard/consolidation/rates`, `group.fx.manage`): the reporting currency and NRB switch, the last 90 days of rates (source NRB or entered) with add/edit in a side sheet, remove, and "Fetch NRB rates" (the last week).
- **Permissions.** `group.reports.read`, `group.fx.manage`: the org admin only (GM excluded with `org.billing.manage` and `org.branding.manage`, `GROUP_ONLY` in `rbac.ts`).
- **Not built:** FX revaluation entries (ADR-036); historical rates for equity; exporting the group reports; rate feeds other than NRB.

### 7.10 Group blocks and deposit schedules (Unit 12.1 built; ADR-037)

- **Tables** (reservations feature, so pick-up shares the inventory code without a feature cycle): `group_block` (terms, `release_date < arrival`, ≤ 60 nights, `status open|released`, its house-account `folio_id`, `version`), `group_block_room` (per type: `rate_minor`), `group_block_night` (`held`, `picked`, CHECK `0 ≤ picked ≤ held`), `group_block_deposit` (due date, amount, label, `reminded_at`), `reservation.group_block_id`. RLS in `0113`; the deposit, room and night tables allow DELETE (a schedule or a removed type is replaced).
- **Inventory** (ADR-037). Held rooms are counted in `room_type_inventory.sold`, so availability, ARI, the CHECK and every booking path see them with no new rule. Holding adds to `sold` only where `physical − out_of_order − sold` covers it (never the overbooking allowance), else NO_AVAILABILITY naming the type and nights, and emits `ari.changed`. Night audit counts rooms from posted `reservation_night`, so stats are unaffected.
- **Pick-up and changes** (`service/inventory.ts`): `fullNights` and `adjustInventory` take the reservation's `groupBlockId`.
  - Open block: selling a night is `picked + 1 WHERE picked < held` (`sold` unchanged); releasing one is `picked − 1`.
  - Released block: the hotel's inventory moves (`sold ± 1`) and `held`/`picked` follow it (upserted for an extension night), so `held` stays the block's share of `sold`.
  - A group stay is priced at the block's rate for its type (`groupRoomRate`), keeps the block's plan (CONFLICT `ratePlanId: ['group_plan']`) and a type the block holds (CONFLICT `roomTypeId: ['not_in_block']`). Lock order: block row, inventory rows, block nights.
- **Release.** `group_block.sweep` (hourly at :15 UTC, platform) queues `group_block.release` for open blocks whose `release_date` is before the business date (dedupe `release:<id>`). Release sets `held = picked` from the business date on, gives the difference back to `sold`, marks the block released and audits `roomNightsReturned`; it is idempotent for the system and a CONFLICT for a person. Staff can release early.
- **Deposits.** Paid is −Σ `folio_posting.amount_minor` of kinds payment and refund on the block's house account, applied to the schedule earliest due first (`deposits.ts`). The sweep queues `group_block.remind` (dedupe `remind:<id>:<business date>`) for a block with a contact email and an unreminded deposit due within 3 days; notifications' `sendGroupDepositReminder` emails what is still owed (English, `GroupDepositEmail`, dedupe by the deposit ids) and marks the deposits reminded, paid ones included. Saving the schedule keeps `reminded_at` for an unchanged date and amount.
- **Staff.** Operations → Groups (`/dashboard/[slug]/groups`, `group_block.read`): upcoming and past groups with room nights used and deposits owed; a side sheet holds a new group (rooms × nights grid). A group's page: rooms used of held per night, the rooming list, deposits against the account (link to the house account), and side sheets to add a guest (guest search composed at the route), edit the group, set deposits and release.
- **Permissions.** `group_block.read` (OA, GM, FOM, FD, ACC, NA, RM, RO), `group_block.manage` (OA, GM, FOM, RM); adding a guest is `reservation.create`.

### 7.11 Partner portal: agencies and companies book their negotiated rates (Unit 12.2 built; ADR-038)

- **Tables** (partners feature): `partner_member` (account, lowercase email, name, `user_id` once claimed, `status invited|active|revoked`, unique per account and email) and `rate_plan_account` (the plans an account books). `rate_plan.is_private` (a negotiated plan, never `bookable_online`: CHECK `rate_plan_private_offline`). `company_account.kind` gains `agency` with `commission_bps` (0–5000, only for an agency); `ar_item.commission_minor`; `ar_write_off.commission`. `reservation.source` gains `portal` and `reservation.company_account_id` names the account that booked it. Migrations `0114`, `0115` (RLS, grants, the FK, the functions and policies below).
- **Sign-in** (ADR-038). `/[locale]/portal` is a Clerk-protected route outside `/dashboard`, so an org-less user isn't sent to organization selection. `partnerPortals()` claims invitations for the user's **verified** Clerk email addresses (`stayflo_partner_claim`), then lists their portals (`stayflo_partner_memberships`). Both are SECURITY DEFINER functions granted to `stayflo_app`, run with no tenant set, and return only the caller's rows. One portal redirects to `/portal/[memberId]`; the membership id identifies the portal, because a property slug is unique only per org.
- **Isolation.** `partnerAction()` and the portal's queries run `withTenant({ orgId, partnerAccountId })`; `tenantTransaction` sets `app.partner_account_id`. Restrictive `partner_scope` policies on `reservation`, `company_account`, `ar_item`, `ar_payment`, `ar_allocation`, `ar_write_off`, `partner_member`, `rate_plan_account` and `rate_plan` then allow only the account's rows (a plan: not private, or linked to the account), and refuse any partner write to `rate_plan`. Staff transactions don't set it, so nothing changes for them.
- **Booking** (`service/portal.ts`): the account must be active; availability is `availabilityIn` with `accountId` (only the account's linked plans); the guest is found by email and last name or created; `createReservation` with `partner: { companyAccountId }` makes a `portal` reservation guaranteed by the company, and window 1 is billed to the account (`linkWindow`). The credit check counts open items plus confirmed and in-house portal bookings at their taxed totals; over the limit is CONFLICT `companyAccountId: ['over_credit_limit', available]`. Audited as `actor_type = partner` (`partner.book`, plus the reservation's own entries), and a `partner_booking` staff notification. Cancelling (`partner.cancel`) is the ordinary cancellation under the plan's policy, never waiving a fee, for the account's own confirmed bookings only.
- **Commission** (agencies). At transfer to the city ledger, an agency's item stores `commission_minor = commissionOf(room revenue, bps, item)`: room revenue is the window's `room` charges before tax (reversals and moves included), half-up, capped at the item. `netOwed` credits the commission not yet written off against what is open. A payment is allocated against the net; an item it clears has its commission written off at once (`ar_write_off.commission = true`, one journal entry Dr `5300` Commissions, Cr City ledger). Statements and the portal show the commission as a credit and the net due.
- **Staff.** A company account's page has a Partner portal section (`city_ledger.manage`): invite by email (`partner.invite`, emails the link through the outbox topic `partner.invited`), end access (`partner.revoke`), and choose the plans it books (`partner.rate_plans`). The account form gains the kind (company or travel agency) and the commission; the rate plan form a Negotiated rate checkbox.
- **Partner.** `/portal/[memberId]`: the account's credit and net due, a search of its rates, a side sheet to book (guest name, optional contact, the agency's reference), its bookings (upcoming and the last 90 days) with cancel, and what it owes.

### 7.12 Dynamic pricing rules (Unit 12.3 built; ADR-039)

- **Tables** (rates feature): `pricing_rule` (base plan, optional room type, name, `kind occupancy|lead_time`, `min_value`/`max_value`, `adjustment_bps` −9000..10000 and not 0, `is_active`, created off). `rate_plan.pricing_floor_bps` (−9000..0) and `pricing_ceiling_bps` (0..10000), null for no limit. `rate_price.base_amount_minor`, `rule_bps`, `locked`: CHECK `rate_price_rule` keeps `(rule_bps = 0) = (base_amount_minor is null)` and a locked night never adjusted. Migrations `0116`, `0117` (RLS, grants, restrictive `partner_scope` refusing partners).
- **Prices.** `rate_price.amount_minor` is always what sells, so availability, booking, the website, the portal and ARI read it unchanged. When rules move a night, the price staff set moves to `base_amount_minor` and `rule_bps` records the summed adjustment. Staff edits (`setPrices`, set or adjust) change the base and clear the adjustment, then the plan is repriced at once.
- **Evaluation** (`pricing.ts` pure, `service/pricing.ts`). Per room type and night from the business date to the horizon: occupancy is sold ÷ (physical − out of order) in basis points, sold including group blocks (as availability counts them); lead time is days from the business date. An occupancy rule matches `[min, max)`, a lead-time rule `[min, max]`; a rule with no room type applies to all. Matching adjustments add up, then clamp to the plan's floor and ceiling and to −90 %..+100 %; the price is base + `percentOf(base, bps)`, at least one minor unit. It always computes from the base, so running again changes nothing. Locked nights are skipped.
- **Writes** are one `UPDATE … FROM unnest(...)` of the changed nights only, applied where the amount and `rule_bps` are still what was read and the row isn't locked, so a concurrent staff edit wins. Each changed plan gets one audit entry `rate_price.auto` (`after.cause`, `cells`, `changes[]` with from, to, bps, occupancy and lead days) and `ari.changed` over the changed nights, so 9.3 pushes the selling prices to every channel. Derived plans follow through `derivePrice` of the parent's selling price.
- **When it runs.** Inline (`repriceIn`, same transaction) after a rule is saved while on, switched on or off, deleted, the limits change, prices are set or unlocked. Hourly, `pricing.sweep` (platform scheduler, `25 * * * *` UTC) emits `pricing.evaluate {propertyId}` for each property with an active rule, deduped per property and hour; the job runs under the system context and audits as the system. Bookings and cancellations between runs are picked up by the next sweep.
- **Preview** (`previewPricingRule`, `rates.read`): evaluates with the rule forced on or off without writing, over the next 60 nights, and lists each change (night, room type, before, after, occupancy, lead days). The page offers it before every switch.
- **UI.** `/dashboard/[propertySlug]/rates/rules`: per base plan, its limits and rules (condition, adjustment, on/off), the rule sheet, the preview sheet, a two-step delete. The rate grid marks adjusted nights (`+10 %`) and locked ones, names the base in each cell's label, edits from the base, and its prices sheet gains Lock and Unlock. Everything needs `rates.manage` (actions `pricing_rule.save`, `pricing_rule.set_active`, `pricing_rule.delete`, `rate_plan.pricing_limits`, `rate_price.lock`).

### 7.13 Stripe and Razorpay guest payments; StayFlo billing outside Nepal (Unit 12.4 built; ADR-040)

- **Gateways by currency.** `providers/stripe.ts` (Checkout Sessions, the hotel's own Stripe account) takes USD, EUR, GBP, AUD, CAD, NZD, SGD, HKD, JPY, CHF, SEK, NOK, DKK, AED, THB, MYR and INR, each with Stripe's minimum; `providers/razorpay.ts` (Payment Links) takes INR from ₹1. `gatewaysFor(currency)` lists them after Khalti and Fonepay, so an NPR property sees Khalti and Fonepay, an INR one Razorpay and Stripe, a USD one Stripe. `PaymentProvider.minimum` is now per currency. Enums `payment_provider` and `payment_method` gain `stripe` and `razorpay` (migration `0118`); both post to the `wallet_clearing` account role like Khalti and Fonepay.
- **Credentials** (`property_secret`, encrypted like Khalti's): Stripe a secret key (`sk_`/`rk_`, test or live) and the webhook signing secret (`whsec_`); Razorpay key ID, key secret and webhook secret. A key whose prefix doesn't match the chosen mode is refused (`live_key_in_test`, `test_key_in_live`). Settings → Payments shows each property's webhook URL `/api/webhooks/<provider>?o=<org>&p=<property>` to add in the provider's dashboard.
- **Paying.** Staff create a link from the folio (the same sheet as Khalti: link, copy, open, QR of the link); the website's checkout offers them through `onlineGateways`. The guest pays on the provider's page and returns to `GET /api/webhooks/<provider>?o=&i=` (shared `gatewayReturn.ts`, now also Khalti's), which settles the intent through the provider's lookup.
- **Webhooks** `POST /api/webhooks/stripe|razorpay?o=&p=`: the signature must verify over the raw body (Stripe `t=,v1=` HMAC with a five-minute window; Razorpay hex HMAC) under that property's secret; then `handleGatewayWebhook` finds the intent by the session or link id and settles it through the lookup, never the event's own fields. Repeats find the intent final and post nothing; a website booking's payment confirms the hold there too. 401 for a bad signature, 500 so the provider retries.
- **Refunds** through the gateway (Stripe `/v1/refunds` against the payment intent, Razorpay `/v1/payments/{id}/refund`) from the folio's refund sheet, like Khalti.
- **StayFlo billing abroad** (`features/platform/service/stripeBilling.ts`, StayFlo's own Stripe account: `STRIPE_BILLING_SECRET_KEY`, `STRIPE_BILLING_WEBHOOK_SECRET`, `src/libs/BillingEnv.ts`). The group's billing currency is set by the market of its first active property: India INR, Nepal manual NPR (§8.5), anywhere else USD. `plan_price (plan_code, currency, price_minor)` holds the INR and USD prices (migration `0119`, placeholders). The billing page offers the plans in that currency; `billing.checkout` opens Stripe Checkout in subscription mode (monthly, `price_data`, metadata `org_id` and `plan_code`, a running trial carried as `trial_end`, the group's Stripe customer reused); `billing.portal` opens Stripe's customer portal (card, invoices, cancel). Both need `org.billing.manage` and are audited; neither changes the subscription.
- **Billing webhook** `POST /api/webhooks/stripe-billing`: signature under StayFlo's secret, then `GET /v1/subscriptions/{id}` with StayFlo's key, then `syncStripeSubscription` in `withSystem()` (ADR-040): plan, status (`trialing`, `active`; `past_due`, `unpaid`, `paused` → past due; `canceled` → cancelled; `incomplete` ignored), period end, `provider = 'stripe'`, `provider_ref`, `provider_customer`, `currency`. An event about an older subscription while a newer one is live is `stale`; an unchanged one isn't audited; a change is audited as the system (`billing.stripe_sync`). `subscription` gains `provider_customer`, `currency`, a unique `provider_ref` and CHECK `subscription_stripe`.

### 7.14 Halls and events (Units 14.2–14.4; ADR-042; built)

- **Booking** *(built, Unit 14.2)*. Times are typed as the property's wall clock and stored as instants (`localInstant`); an end at or before the start is the next day's. The service refuses a day before the business date (unless the event already had it), an actual headcount before its day, a layout the venue doesn't seat, an inactive venue new to the event, and two of the event's own sessions overlapping in one venue. The event page recomputes its warnings from what is stored (`warningsFor`), so they stay visible after the save. The front desk creates an event (number from `event_sequence`), its days and sessions. Saving checks overlaps in the same transaction: sessions of other open events in the venue and time come back as warnings with the action's success; a confirm, or a change to a confirmed event, sets `blocks_venue` and lets the exclusion constraint refuse a clash, mapped to CONFLICT naming the other event. Lock order: event row, then its sessions.
- **Charges** *(built, Unit 14.3)*. `eventBilling.ts` (pure) computes billed people per day (`max(guaranteed, actual ?? guaranteed)`), per meal (`max(planned, served ?? planned)`), a package's quantity (billed people summed over its dates), line discounts, then the event discount allocated across items in proportion, and the limit check; `postingPlan` turns the bill into postings (the gross, then a negative line for a discount). The estimate runs that same plan through the tax engine without posting, so it matches what close posts. A save whose discounts change and total more than `event_setting.discount_limit_bps` of the charges before tax needs `event.discount` (FORBIDDEN `discount: over_limit` with the limit); the form warns as it is typed.
- **Account** *(built)*. Creating an event creates its house-account folio, payee the organiser and PAN; a later change of organiser updates the payee while the folio is open. Advances are ordinary payments on it; the city ledger, invoicing and refunds act on it on the house-account page, so no new ledger flows.
- **Close** *(built)*. `event.close` locks the event, needs it confirmed and the business date on or after its last day, refuses a stale form (VERSION_CONFLICT when its days or meals changed), stores the actuals and plates served, refuses if an item has no charge code, posts every item through `postEventCharges` on the business date (source `event`), and marks the event completed with `closed_at`/`closed_by`. Concurrency: the row lock and the unique source index.
- **Cancel** *(built)*. On or before the free date (`free_cancel_until`, else the property's days before the first day) nothing posts. After it the fee (percent of the pre-tax estimate, or an amount) posts on EVENT_CXL as `event:<id>:cancel`; `event.discount` can waive it with a reason, stored on the event. Sessions stop blocking in the same transaction.
- **Kitchen** *(built, Unit 14.4)*. The kitchen page has a Room service / Catering switch (`localStorage`, per device); only the side shown renders, refreshes and chimes, and the other shows its waiting count. The Catering side reads `event_meal` for the business date's confirmed events by `serve_at`, each labelled EVENT n with the venue in use at that time. Moves use `kot.prepare`, lock the event row, don't change its version and never post; the plates served become the close's defaults. The board components live in the restaurant feature and take the events feature's reads from the page.
- **Paperwork** *(built)*. The event order sheet (per day: sessions, venues, layouts, headcounts, meals with times, plates and notes; extras; requests) and the attendance sheet (one page a day, a signature column) are `.paper` pages under the event (en, ne, dual date on a Nepal calendar). Attendees are typed in (a save replaces the list) or uploaded: the action decodes the file (base64, ≤ 512 KB), reads it with the imports parser, maps headings in English or Nepali, refuses the whole file if any row is invalid, and appends.
- **Groups** *(built)*. `event.group_block_id` links a group block for overnight guests (unique: a block serves one event); the event page links an open block or starts one at `/groups?event=<id>`, prefilled with the event's name, nights and contact and linked once created; the block's page names its event. Rooms stay in the room system, halls in the event system.
- **Report** *(built)*. Reports → Events: by type and status for events whose first day is in the range: events, days, guaranteed, people billed and revenue before tax (charge postings from closing and cancelling, less their reversals); CSV and XLSX exports as every report.

### 7.15 Money out: vendors, bills and accounts payable (Unit 15.1 built; ADR-043)

- **Vendors** (`vendor`, per property). `payables.vendor.save` (`payables.manage`) creates and edits one: tax ID checked for the market, required when `vat_registered` (`taxId: ['required_for_vat']`), a usual expense account (an active expense, or an asset with no system key other than 1200), name unique case ignored (CONFLICT `name: ['taken']`). Switched off, never deleted; an inactive vendor takes no new bills (`vendorId: ['inactive']`).
- **Bills** (`payables.bill.record`, `payables.manage`, idempotent). The vendor's bill as printed: its number (unique per vendor, CONFLICT `billNumber: ['taken']`), its date (not after the business date, `future`), a due date (default bill date + terms; not before the bill date) and 1–100 lines. A line's amount is quantity (thousandths) × unit price, rounded half up; its VAT is what the paper says, checked against the market's purchase rate (`purchaseVatBps`, NP 13%) within one unit of currency (`lines.N.vat: ['off_rate']`) and refused for a vendor not VAT registered (`not_registered`). Journal (source `payables`, business date): Dr each line's account, Dr 1200 Input VAT, Cr 2200 Accounts payable.
- **Payments** (`payables.payment.record`, `payables.pay`, idempotent). Locks the vendor; never more than it is owed (`amount: ['over_balance', owed]`); a bank payment needs its reference. Allocated to the oldest open bills first. With a TDS type the tax is `tdsOf(base, rate)` on `tdsBase` (default the amount, never more than it); the form starts the base at the open bills' share before VAT. Journal: Dr 2200 the amount, Cr the method's account (cash, or bank for bank and other) the amount − TDS, Cr the TDS type's account the TDS.
- **Credit notes** (`payables.credit.record`, `payables.manage`). On one open bill, at most its open amount (`over_open`), VAT at most the bill's (`over_bill_vat`) and none for a vendor not VAT registered. Journal: Dr 2200, Cr the account, Cr 1200.
- **Cancelling** (`payables.bill.cancel`, `payables.manage`). Only a bill with nothing paid or credited (`billId: ['settled']`, `['cancelled']`); posts the reversal of its entry (`reverses_entry_id`).
- **Accounts.** 1200 Input VAT (named per market), 1300 Inventory, 2200 Accounts payable and 2300 TDS payable, and expense accounts 5110 and 5400–5990, are seeded with the chart and backfilled by migration `0133` for existing properties. Payables find 1200 and 2200 by code (like 5300 Commissions) and refuse with CONFLICT `accounts: ['not_set_up', code]` when they are gone.
- **Aging and reports.** Bills age from their bill date (`agingOf`, shared with the city ledger in `src/utils/aging.ts`). Reports gain `ap_aging` (as of a date: one row per vendor with an open amount, by age and overdue) and `purchases` (by expense account for bills dated in the range, less credit notes, cancelled bills left out).
- **Staff.** Finance → Vendors: the ageing strip and each vendor's owed and overdue amounts; a vendor page with bills newest first (each opens to its lines), payments and credit notes, side sheets for the vendor, a bill with live totals and the VAT suggestion, a payment with TDS, a credit note and a cancel; a printable statement (`/vendors/[vendorId]/statement`, `.paper`).
- **Permissions.** `payables.read` (OA, GM, ACC, NA, RO), `payables.manage`, `payables.pay` (OA, GM, ACC).
- **Concurrency.** The vendor row lock serializes payments: of eight concurrent payments that together exceed what is owed, only those that fit succeed (`payables.pg.test.ts`).
- **Not built (later units):** payments to several vendors at once, a payment on account beyond what is owed, reversing a payment.

### 7.16 Quick expenses and approvals (Unit 15.2 built; ADR-043)

- **Recording** (`expense.record`, permission `expense.record`, idempotent). The amount paid with VAT included, an active category, the method (a bank one needs its reference), who was paid (a vendor, or a typed payee and tax ID), a reference, a note and a receipt key. VAT needs the payee's tax ID: a vendor's only when it is VAT registered (`vat: ['not_registered']`), otherwise the typed one (`payeeTaxId: ['required_for_vat']`); it is checked against the market's rate on the amount before VAT, within one unit (`off_rate`), and must be below the total (`over_amount`). The receipt key must be this property's `receipt` key (`receiptKey: ['invalid']`).
- **Approval limit.** `payables_setting`, or the market default (`defaultExpenseApprovalLimit`). Up to it, or recorded by someone with `expense.approve`, an expense is journaled at once (source `expense`, business date): Dr the category's account the amount before VAT, Dr 1200 Input VAT, Cr the method's account the total. Above it, it is stored unjournaled with `needs_approval`. `payables.settings.update` (`accounting.manage`) changes the limit.
- **Deciding** (`expense.decide`, `expense.approve`). Approving journals the expense on the business date of the approval; rejecting needs a reason and journals nothing. The `expense_decision` PK allows one decision (`expenseId: ['decided']`): the app can't lock `expense` rows (it has no UPDATE grant), so a concurrent second decision fails its insert and rolls back with its journal entry.
- **Reversing** (`expense.reverse`, `expense.record`). Only a journaled expense (`not_journaled`), with a reason; posts the reversal of its entry (`reverses_entry_id`). An approver reverses any; whoever recorded one only on the same business date (`FORBIDDEN`, `not_yours`).
- **Categories** (`expense_category.save`, `accounting.manage`). An active expense account, a name unique case ignored; switched off, never deleted. An account an active category uses can't be switched off (`isActive: ['in_use']`, like charge codes). Bill lines (15.1) can be picked by category, which must be active and on the line's account.
- **Receipts and bill photos.** Upload kind `receipt` (JPEG, PNG, WebP, HEIC, PDF; 10 MB). `requestReceiptUpload` (not an action: nothing is stored until an expense or bill names the key) needs `expense.record` or `payables.manage`; `openReceipt` gives a one-minute link to those with `expense.record` or `payables.read`.
- **Report** `expenses`: journaled expenses by category over a range, each on the day it was journaled (recorded or approved), reversals taken off on their own day, so a closed period doesn't change.
- **Staff.** Finance → Expenses (a business day, default today): the day's spending, cash out of the drawer, VAT to claim and what waits; the waiting list with Approve and Reject for approvers; the day's list filtered by category, method and recorder; a quick add sheet (amount first, category chips, method, payee or vendor, VAT with the tax ID, a receipt photo from the phone's camera) that says when an amount will wait; the detail with its receipt and reversal. Settings → Accounting gains the approval limit and the categories.
- **Isolation.** `tests/integration/payables-rls.int.test.ts` fills every money-out table (15.1 and 15.2) in two orgs through the actions and reads and writes across them.

### 7.17 The cash drawer and money out in the night audit (Unit 15.3 built; ADR-043)

- **Where it lives.** In `features/payables` (money out), reading the other features' cash through their `index.ts`: `folioCashSince` (folio payments and refunds: guests, house accounts and events all pay through folios) and `cityLedgerCashSince` (company and agency payments).
- **Expected amount** (`cashPosition`). The last count's counted amount, plus every cash row *written after that count* (by `created_at`, compared as `timestamptz` text so no microseconds are lost): folio cash payments less cash refunds, company cash payments, cash expenses journaled (recorded or approved) less those reversed, cash vendor payments less the TDS withheld, and deposits less withdrawals. By time rather than business date, so a payment taken after the night's count goes to the next count, and a day nobody counted rolls into the next one. Payments are counted in the property currency.
- **Counting** (`cash.count`, permission `cash.count`, idempotent). Once a business date, while the day is open (`businessDate: ['counted']`, or the day's status). By note (the market's notes, each once: Nepal 1,000–5, India 500–10; coins as one amount; elsewhere a total only) or as a total. The **first count is the opening count**: it sets the starting cash, with nothing expected and no journal, because StayFlo can't know what was in the drawer before. After it, a difference needs a reason (`reason: ['required']`, with `difference`) and is journaled (source `cash`): over is Dr Cash on hand, Cr 5110 Cash over and short; short the other way. 5110 is found by code like the other payables accounts. Two people counting at once: the one-per-day index lets one through.
- **Bank** (`cash.transfer`, permission `cash.transfer`). A deposit needs its slip number and can't exceed the expected amount (`amount: ['over_cash']`, with `expected`); a withdrawal may carry a cheque number. Journaled Dr Bank, Cr Cash on hand (or back).
- **Night audit.** Two pre-checks: `expense_waiting` (each expense above the limit no manager has decided; acknowledged, it keeps waiting and stays out of the books) and `cash_count` (one item, the property's id, while the day has no count). The scheduled audit auto-acknowledges them like the others. Step 4 writes `expenses_minor`, `bills_minor` and `vendor_paid_minor` from `moneyOutOn` (expenses journaled that day less reversals; bills recorded less credit notes and cancellations; vendor payments before TDS), rewritten on a rerun.
- **Report** (ADR-041). Sheet 1 gains **Money out**: the three figures; expenses by category (the `expenses` report for the day); vendor payments by method (settled, TDS, paid out); the cash drawer (opening, in, out, banked, expected, counted, difference and reason, or "not counted", or the opening count); and the **estimated profit**: revenue before tax less expenses and bills before VAT, labelled an estimate because bills count on the day they're recorded. The night audit page shows the closed day's payments received, money out, estimated profit and cash count beside the report (`dayMoney`).
- **Staff.** Finance → Cash (`cash.count` or `cash.transfer`): what should be in the drawer, how it's made since the last count, the count in the side sheet (by note, with the counted amount and difference as it is typed, and a reason once they differ), deposits and withdrawals, and the last 14 counts and 20 transfers.
- **Tests.** `tests/integration/cash.int.test.ts` (opening count, the expected amount from every feature, differences, time-based windows, notes, transfers, the audit guard, pre-checks, statistics and the report's figures); the two money-out tables joined the isolation test; the night audit tests now count the drawer or acknowledge it.

### 7.18 Stores (Unit 15.4 built; ADR-043)

- **Where it lives.** A new feature, `features/stores` (the name `inventory` is room stock). Payables depends on it (a bill line receives stock, a cancelled bill returns it) through its `index.ts`; it depends on accounting (journals, expense categories) and never on payables.
- **Quantities and values.** Bigint thousandths of the item's unit and bigint minor units (rule 5); `src/utils/quantity.ts` holds `toMilli`, `fromMilli`, `lineAmount`, `valueOut` and `averageCost`, shared with bills.
- **The movement engine** (`service/movements.ts`). An operation locks the balances it touches (`INSERT … ON CONFLICT DO NOTHING`, then `SELECT … FOR UPDATE`) in store-and-item order, values what leaves on a copy of them at **moving average cost**, the last unit out taking whatever value is left, posts one journal entry (source `stores`, netted per account), then applies each movement to its balance and writes it with the balance after it. An issue of more than the store holds is refused (`lines.i.quantity: ['over_balance', held]`); the balance CHECK is the last guard. Concurrent issues queue on the row lock (`stores.pg.test.ts`).
- **Movements.** Receipt: a bill line with a stock item and store is charged to Inventory (1300) instead of its account and raises the balance by its amount before VAT; the bill's own entry debits Inventory. Opening stock (`stores.opening`, `stores.manage`): stock without a bill at a unit cost, Dr Inventory, Cr Owner's equity (3000). Issue (`stores.issue`) to a department (kitchen, housekeeping, rooms, engineering, events, other) and waste (with a reason): Dr the item's expense-category account, Cr Inventory. Transfer: out of one store and into another at the same value, one `transfer_id`, no journal. Return: a cancelled bill takes its stock back out at today's average cost, refused if a store holds less than it brought in (`billId: ['over_balance', held]`); the bill's reversal credits Inventory at what it cost, so the difference is journaled between Inventory and the item's account. Inventory in the books always equals the sum of the balances (asserted in the tests).
- **Counts** (`stores.count`). One store in one go: each counted item's difference from its locked balance is an adjustment (missing at average cost with the last-unit rule; found at average cost, or the item's last cost in where the store held none), journaled between Inventory and the item's account, with the count's reason, required when anything differs. Items left blank aren't counted.
- **Reports.** `stock_on_hand` (as of a date, from the movements), `stock_movements` (the range, out negative) and `consumption` (issues net of returns, by department and item), under `reports.read`; the report column kind `quantity` (a `#,##0.###` number in the workbook).
- **Staff.** Operations → Stores (`stores.read`): stock value, items held, items at or below their reorder level, stock by store (a filter), each item's movements in a side sheet (`?item=`), recent counts; sheets to issue, move, write off, take in opening stock, add and edit items and manage stores; Stores → Count (`/stores/count?store=`). The bill form offers stock items (with a store) beside categories and accounts.
- **Role.** `storekeeper` (PRD §3 column STK): `stores.read`, `.manage`, `.issue`, `.count`, and `payables.read` and `payables.manage` to record the bills stock comes in on (not to pay them). `stores.request` exists for Unit 15.5's kitchen requisitions.
- **Tests.** `tests/integration/stores.int.test.ts` (the storekeeper's flow, refusals, rounding, transfers, waste, opening stock, bill cancellation, reports, roles, append-only), `stores-rls.int.test.ts`, `stores.pg.test.ts`, `src/utils/quantity.test.ts` and the screens in en and ne.

### 7.19 Kitchen requisitions, recipes and food cost (Unit 15.5 built; ADR-043)

- **Requisitions** (`service/requisitions.ts`). The kitchen asks a store (`stores.requisition.create`, `stores.request`): items (active) and quantities, a note. The storekeeper issues it (`stores.requisition.issue`, `stores.issue`) with the requisition row locked: each line at most what is still to come (`lines.i.quantity: ['over_remaining', remaining]`) and at least one line above 0; what goes is an ordinary issue to the requisition's department through the movement engine's `issueLines` (average cost, journaled, refused past the store's balance), its movements naming the requisition. Status: `issued` once every line is, otherwise `part_issued`, and more can follow. It ends early with a reason: closed by the storekeeper (`stores.requisition.close`, `stores.issue`), or withdrawn by whoever asked while nothing is issued (`stores.requisition.withdraw`, `stores.request`; another's is `not_yours`). An issued or closed one refuses further changes (`requisitionId: ['issued' | 'closed']`).
- **Recipes** (`service/recipes.ts`, `stores.recipe.save`, `menu.manage`). A menu item's batch: stock items and quantities and the portions it makes; no lines removes it. For costing only: nothing moves stock on a sale.
- **Dish cost.** A line costs its quantity at the item's average cost across the stores (value over quantity of the balances), or, when no store holds it, at its last cost in (the latest receipt or opening stock); an item never received has no cost and marks the recipe `incomplete`. Lines are summed to a thousandth of a minor unit and the portion is rounded once. Food cost = portion cost ÷ price before tax, in basis points.
- **Food cost report** (`food_cost`, `reports.read`). Per stock item over a range: expected use = Σ (room-service items delivered on business dates in the range + event plates served on event days in the range) × today's recipe ÷ portions; actual = issues to the kitchen in the range; both valued at the period's kitchen issues' average cost of the item (today's cost when none was issued); and the difference (waste, over-portioning or a dish without a recipe). Today's recipes apply to the whole period.
- **Night audit.** The workbook's Money out gains **Food cost**: food and drink revenue before tax (charges under `fnb` charge codes), stock issued to the kitchen that day at cost, and the share, with a note that issues and use fall on different days.
- **Staff.** Restaurant & kitchen → Stock requests (`/stores/requests`, `stores.request` or `stores.issue`): waiting requests with what was asked and what came, the last 20 issued or closed; sheets to ask, issue (each line filled with what is still to come, capped by what the store holds), close and withdraw. Stores → Recipes and food cost (`/stores/recipes`, `menu.manage` or `stores.read`): each dish's price, portion cost and food cost; the recipe in a side sheet (`?item=`), costed as it is typed. The menu gains a Food cost column linking to the recipe (for `menu.manage` or `stores.read`); Stores links to both pages.
- **Tests.** `tests/integration/kitchen-stock.int.test.ts` (part issues and balances, refusals, close and withdraw, permissions, recipe costs, expected use from seeded orders and plates, a sale moving no stock, the night audit figure); the four tables joined `stores-rls.int.test.ts`; the screens in en and ne.

### 7.20 Shared event equipment and event costs (Unit 15.6 built; ADR-043)
- **Items** (`service/equipment.ts`, `event.equipment.create/update/set_active`, `inventory.manage`). A name, a Nepali name and how many the hotel owns; switched off rather than deleted (existing bookings keep it, new ones can't add it).
- **Booking.** A session books items by quantity (up to 12 lines). Use is counted as the **peak at any instant**: at the start of each overlapping session, the sum of the sessions running then. Two sessions that overlap a third but not each other never add up. The same rule runs in three places: the database trigger, the service (`shortfallsOf`) and the form (`equipmentUse.ts` `peakUse`, client-safe).
- **Open vs confirmed.** Open events (enquiry, tentative) only warn (`kind: 'equipment'`, naming the item, what is owned, the peak booked and the other events). Confirming, or saving a confirmed event, is refused by the service with `CONFLICT` and `fieldErrors.equipment = ['short']` plus `item`, `owned`, `date` and the first other event. The trigger locks the item row (`FOR UPDATE`) and counts only venue-holding sessions, so two confirms racing for the last projector serialize and the second fails (`23514 event_equipment_owned`, mapped in `errors.ts`). Cancelled and lost events free their equipment.
- **Costs.** `expense.event_id` and `purchase_bill_line.event_id` (not on a stock line: stock is costed when issued, §7.18). The choices are open events and those whose last day was within 60 days, lost excluded. `getEventCosts` (shown with `payables.read`): journaled, non-reversed expenses (total − VAT) and lines of bills not cancelled (before VAT); revenue is the posted charges before tax once the event is closed, cancelled or lost, otherwise the estimate; margin and margin %. The events report gains `costs` and `margin`.
- **Staff.** Settings → Venues → Shared equipment (table, side sheet, switch off and on, upcoming bookings). The event form gives each session an Equipment row with "x of y free" at that time (other events' bookings and the event's own sessions), in warning colour when short. The event page shows the Costs section; the expense form and each bill line get an event picker.
- **Tests.** `tests/integration/event-equipment.int.test.ts` (set-up and permissions, warned then refused, the peak rather than the sum, the trigger when the service is bypassed, costs, margin and the report); `events.pg.test.ts` (5 events racing for 2 projectors: exactly 2 confirmed); both tables in `rls.int.test.ts`; the screens in en and ne (`equipment.test.tsx`, `expenses.test.tsx`).

## 8. Async processing: outbox, BullMQ, worker

```mermaid
sequenceDiagram
  autonumber
  participant SV as Domain service
  participant DB as Postgres
  participant RL as Outbox relay
  participant RQ as Redis BullMQ
  participant WK as Worker handler

  SV->>DB: business writes + INSERT outbox in same tx
  DB-->>SV: COMMIT, event durable
  loop every 1s or on wake
    RL->>DB: SELECT pending outbox FOR UPDATE SKIP LOCKED LIMIT 100
    RL->>RQ: queue.add(topic, payload, jobId = outbox.id)
    RL->>DB: UPDATE outbox SET dispatched_at = now()
  end
  RQ->>WK: deliver job
  WK->>DB: INSERT job_run ON CONFLICT DO NOTHING, skip if succeeded
  WK->>DB: withTenant(orgId from payload), do work in tx, mark job_run succeeded
  alt failure
    WK-->>RQ: throw, exponential backoff, max attempts
    RQ-->>WK: after max attempts, job_run dead and Sentry alert
  end
```

- **Exactly-once effect = at-least-once delivery + idempotent handlers.** Two layers deduplicate: the BullMQ `jobId` (while the job is retained) and `job_run.idempotency_key` (permanent). Handlers that write the DB mark `job_run` succeeded **in the same tx** as their effects.
- **Queues:** `default`, `night-audit` (concurrency 1 per property via a group key), `imports` (CPU/IO heavy, low concurrency), `exports`, `payments` (verification polling, expiry), `channels` (ARI push, Unit 9.3).
- **Schedulers (BullMQ job schedulers, `upsertJobScheduler`):** 11, declared in `src/server/schedulers.ts` and listed with their schedules in §8.1. Each is a platform job that only reads and fans out tenant work through `emit()`; `inventory.materialize:daily` also runs once at startup to fill the +730-day horizon.
- **Dead-letter handling:** `job_run.status='dead'` appears in the super-admin DLQ UI with payload, error and a **Retry** button that re-enqueues with the same idempotency key.
- **Retention:** BullMQ `removeOnComplete: { age: 86400 }`, `removeOnFail: { age: 7 * 86400 }`. Postgres (`job_run`, `outbox`) is the long-term record.
- **Deployment:** the worker reads `DATABASE_URL_DIRECT`, the provider's unpooled endpoint (ADR-028), for long transactions. `SIGTERM` closes workers gracefully (`worker.close()`), so in-flight jobs finish or are retried.

**As built (Unit 0.7)**
- **Code layout:**
  - `src/server/topics.ts`: topics, their Zod payloads, queue and attempts. Shared by the app and the worker.
  - `src/server/outbox.ts`: `emit(tx, topic, payload, { dedupeKey?, delayMs?, orgId? })`.
  - `src/workers/relay.ts`: `relayOnce`. Failed enqueues stay pending with exponential backoff (5s doubling, capped at 10 min). Unknown topics fail per row without blocking the batch.
  - `src/workers/runJob.ts`: the idempotent job wrapper.
  - `src/workers/registry.ts`: topic → handler. A mapped type makes a missing handler a compile error.
  - `src/workers/index.ts`: boots the relay loop (1s poll; immediately again after a full batch), the BullMQ workers for the queues in use, `/healthz` (checks DB and Redis) and graceful shutdown.
- **`runJob` steps:**
  1. A system transaction claims the `job_run` row and increments `attempts`. A row that already succeeded is skipped.
  2. The handler runs in `withTenant(orgId)`, or in a system transaction for platform jobs. In the same transaction it marks the row succeeded, conditionally on it not already being succeeded, so a concurrent duplicate rolls its effects back.
  3. On error the row becomes `failed`, or `dead` once `attempts >= TOPICS[topic].attempts`, and the error is rethrown so BullMQ retries with exponential backoff (5s).
- **Runtime:** kernel modules import `server-only`, which throws in plain Node. The worker therefore runs with `--conditions=react-server`, which resolves it to an empty module (`worker:dev` via tsx, and `worker:build` via esbuild into `dist/worker/index.mjs` with packages external). The worker never imports `next/*` or React.
- **Config:** `src/libs/WorkerEnv.ts` (`DATABASE_URL`, `DATABASE_URL_DIRECT`, `REDIS_URL`, `WORKER_PORT`, `WORKER_LOG_LEVEL`, optional `SENTRY_DSN`). It's separate from `Env.ts`, which requires the app's Clerk keys. Logs go to console as JSON lines (logtape).
- **Deploy:** `Dockerfile.worker`.
- **Dead jobs** (Unit 7.3): `runJob()` takes an optional `onDead` callback, called once, on the attempt that marks the row `dead`. The worker's `reportDead` logs it at `error` and, when `SENTRY_DSN` is set, sends it to Sentry (`@sentry/node`, tags `service=worker`, `topic`, `orgId`; fingerprint `dead-job` + topic, so one issue per topic). The DLQ UI is §8.2; a group's latest failed and dead jobs also show on its admin page (§8.4).
- *Unit 1.2:* the `JobHandler`/`JobContext` types moved to `src/server/jobs.ts`, so feature `jobs.ts` files don't import from `src/workers`. Feature handlers are exported through the feature's `index.ts` and registered in `src/workers/registry.ts`. Schedulers are declared in `src/server/schedulers.ts` (`SCHEDULERS`, shared with the queue dashboard since §8.2) and upserted by id, so every replica may register them.
- **Manual check:**
  1. `docker compose up -d redis` (`REDIS_PORT=6380` if 6379 is taken; then set `REDIS_URL=redis://127.0.0.1:6380`).
  2. `npm run dev` for the database, then `npm run worker:dev`.
  3. `insert into outbox (topic, payload) values ('system.ping', '{}')`.
  4. `job_run` shows `succeeded` with `{ pong: true }` within about a second, and `curl localhost:8081/healthz` returns `{"ok":true}`.

### 8.1 Every queue flow, as built (through Unit 12.4)

The diagrams below trace the code, not the plan: `src/server/outbox.ts` (`emit`), `src/workers/relay.ts` (`relayOnce`), `src/workers/index.ts` (queues, workers, schedulers, health, shutdown), `src/workers/runJob.ts` (idempotent execution), `src/server/topics.ts` (45 topics, 6 queues) and each feature's `jobs.ts`.

#### The whole pipeline

Nothing in the app talks to Redis. Work starts as an outbox row written in the business transaction, either by a server action's service or by a job that fans out more work. The worker process does everything else.

```mermaid
flowchart LR
  subgraph APP["Next.js app"]
    A["Server action<br/>action() → service"] -->|"emit(tx, topic, payload)"| OB
  end
  subgraph PG["Postgres"]
    OB[("outbox<br/>row per event")]
    JR[("job_run<br/>row per job")]
    BIZ[("business tables")]
  end
  subgraph WRK["Worker process (src/workers/index.ts)"]
    RL["Relay loop<br/>relayOnce() every 1s"]
    SCH["Job schedulers<br/>upsertJobScheduler()"]
    BW["BullMQ Worker per queue<br/>concurrency 5"]
    PJ["processJob()<br/>Zod-parse payload"]
    RJ["runJob()<br/>claim → handler → mark"]
    H["Feature handler<br/>HANDLERS[topic]"]
  end
  subgraph RD["Redis (BullMQ)"]
    Q1["default"]
    Q2["night-audit"]
    Q3["imports"]
    Q4["exports"]
    Q5["payments"]
  end
  OB -->|"due rows, SKIP LOCKED"| RL
  RL -->|"queue.add(topic, data, jobId = outbox.id)"| RD
  SCH -->|"repeatable jobs (platform topics)"| RD
  RD --> BW --> PJ --> RJ --> H
  RJ <--> JR
  H -->|"effects in the same tx"| BIZ
  H -->|"emit() fan-out or next step"| OB
```

#### One job, end to end

```mermaid
sequenceDiagram
  autonumber
  participant SV as Service (in action or job)
  participant DB as Postgres
  participant RL as Relay loop
  participant RQ as Redis / BullMQ
  participant BW as BullMQ Worker
  participant RJ as runJob
  participant H as Handler

  SV->>DB: business writes
  SV->>DB: emit(): Zod-check payload, INSERT outbox ON CONFLICT DO NOTHING
  Note over SV,DB: org_id from the tenant tx (RLS), or options.orgId, or null for platform.<br/>dedupe_key: unique per (org, topic, key), a duplicate is dropped.<br/>delayMs sets available_at in the future.
  SV->>DB: COMMIT (rollback = the job never existed)

  loop every 1s, at once after a full batch of 100
    RL->>DB: system tx: SELECT outbox WHERE dispatched_at IS NULL AND available_at ≤ now() FOR UPDATE SKIP LOCKED LIMIT 100
    alt topic known and Redis reachable
      RL->>RQ: queue.add(topic, {orgId, payload}, jobId = outbox.id, attempts, backoff 5s exponential)
      RL->>DB: UPDATE outbox SET dispatched_at = now()
    else unknown topic or add() threw
      RL->>DB: attempts + 1, last_error, available_at = now() + 5s · 2^n (max 10 min)
    end
  end
  Note over RL,RQ: Crash after add() but before COMMIT: the row is relayed again,<br/>BullMQ ignores the repeated jobId while it keeps the job.

  RQ->>BW: deliver job (queue from TOPICS[topic].queue)
  BW->>RJ: processJob(): topic known, payload re-parsed with Zod
  RJ->>DB: system tx: INSERT job_run(key = job id) ON CONFLICT DO NOTHING, SELECT … FOR UPDATE
  alt job_run already succeeded
    RJ-->>BW: skipped
  else first or repeated attempt
    RJ->>DB: status running, attempts + 1 (claim committed)
    RJ->>H: tenant tx (withTenant orgId, RLS) or system tx (platform job)
    H->>DB: effects, may emit() follow-up events
    RJ->>DB: same tx: job_run succeeded WHERE status ≠ succeeded
    alt no row updated (a duplicate delivery won)
      RJ-->>BW: rollback effects, skipped
    else updated
      RJ->>DB: COMMIT effects + succeeded + follow-up outbox rows together
      RJ-->>BW: succeeded, result stored on job_run
    end
  end
  alt handler threw
    RJ->>DB: system tx: job_run failed, or dead once attempts ≥ TOPICS[topic].attempts
    RJ-->>BW: rethrow
    BW->>RQ: retry with exponential backoff (5s, 10s, 20s …) until BullMQ attempts run out
  end
  Note over RQ: removeOnComplete after 1 day, removeOnFail after 7 days.<br/>Postgres (outbox, job_run) is the lasting record.
```

#### Row states

```mermaid
stateDiagram-v2
  direction LR
  state "outbox row" as O {
    [*] --> pending: emit() commits
    pending --> pending: relay add() failed, retried later
    pending --> dispatched: queue.add() ok
    dispatched --> [*]
  }
  state "job_run row" as J {
    [*] --> running: runJob claims (attempts+1)
    running --> succeeded: handler tx commits
    running --> failed: handler threw, attempts left
    failed --> running: BullMQ retry
    running --> dead: handler threw, attempts used up
    succeeded --> [*]
    dead --> [*]
  }
```

- A failed handler leaves a business-level state too, where the feature has one (an import batch `failed`, a night audit step `failed`, a report export `failed`). Those are written by the handler itself, not by `runJob`.
- `dead` rows are kept. Nothing retries them automatically; a superadmin retries them from `/admin/queues` (§8.2).

#### Schedulers (repeatable jobs)

Registered by every worker replica at start (`upsertJobScheduler`, by id, `tz: UTC`, `immediately: true`); BullMQ runs each occurrence once. They bypass the outbox because they carry no business change: each is a platform job (`orgId: null`, system transaction) that only reads and fans out tenant work through `emit()`.

```mermaid
flowchart TB
  S1["inventory.materialize:daily<br/>30 0 * * * (06:15 NPT)"] --> J1["inventory.materialize_all<br/>(platform)"]
  S2["payments.poll<br/>*/2 * * * *"] --> J2["payments.poll<br/>(platform)"]
  S3["night_audit.tick<br/>* * * * *"] --> J3["night_audit.tick<br/>(platform)"]
  S4["restaurant.prune_guest_attempts:daily<br/>0 21 * * * (02:45 NPT)"] --> J4["restaurant.prune_guest_attempts<br/>(platform)"]
  J1 -->|"emit per active property<br/>dedupe propertyId:businessDate"| E1["inventory.materialize"]
  J2 -->|"emit per waiting intent<br/>dedupe intentId:2-minute bucket"| E2["payments.verify"]
  J3 -->|"emit per property past its audit time<br/>dedupe propertyId:businessDate"| E3["night_audit.scheduled"]
  J4 -->|"DELETE attempts older than 7 days"| D4[("guest_access_attempt")]
```

The diagram shows the first four. All 11, in `src/server/schedulers.ts` (cron in UTC):

| Scheduler | Cron | Fans out |
|---|---|---|
| `inventory.materialize:daily` | `30 0 * * *` (and at startup) | `inventory.materialize` per active property |
| `payments.poll` | `*/2 * * * *` | `payments.verify` per waiting gateway intent |
| `night_audit.tick` | `* * * * *` | `night_audit.scheduled` per property past its audit time |
| `restaurant.prune_guest_attempts:daily` | `0 21 * * *` | deletes guest QR attempts older than 7 days |
| `channel.pull_all` | `*/2 * * * *` | `channel.pull` per receiving connection (OTA bookings whose webhook never came) |
| `channel.sweep` | `* * * * *` | `channel.push` for changes the debounced push missed |
| `channel.alerts` | `*/5 * * * *` | `notification` to GMs for failing channels and waiting OTA bookings |
| `channel.resync_all:daily` | `30 20 * * *` | `channel.resync` per syncing connection (Channex allows one full sync a day) |
| `fx.nrb_all:daily` | `0 6 * * *` | `fx.nrb_fetch` per group with the NRB feed on |
| `group_block.sweep:hourly` | `15 * * * *` | `group_block.release` past the release date, `group_block.remind` for deposits due soon |
| `pricing.sweep:hourly` | `25 * * * *` | `pricing.evaluate` per property with an active pricing rule |

#### Topic map

| Queue | Topic | Emitted by | Handler (feature `jobs.ts`) | Attempts |
|---|---|---|---|---|
| default | `system.ping` | a manual outbox insert (health check) | `systemPing` | 3 |
| default | `inventory.materialize_all` | scheduler | `materializeAll` | 3 |
| default | `inventory.materialize` | `materializeAll` | `materializeProperty` → `ensureHorizon` | 5 |
| default | `reservation.created` | `createReservation` | `reservationCreated` (no consumer yet) | 5 |
| default | `reservation.cancelled` | `endReservation` (cancel, no-show) | `reservationCancelled` → `postCancellationFee` | 5 |
| default | `restaurant.prune_guest_attempts` | scheduler | `pruneGuestAttempts` | 3 |
| payments | `payments.poll` | scheduler | `pollIntents` | 3 |
| payments | `payments.verify` | `pollIntents` | `verifyIntent` → `settleIntent` | 5 |
| exports | `invoice.render_pdf` | `issueInvoice`, `issueCreditNote` | `renderInvoicePdf` | 5 |
| exports | `report.export` | `requestExport`, audit step `exports` | `renderReportExport` | 3 |
| night-audit | `night_audit.tick` | scheduler | `tickAudits` → `queueDueAudits` | 3 |
| night-audit | `night_audit.scheduled` | `queueDueAudits` | `runScheduledAudit` → `startScheduledAudit` | 3 |
| night-audit | `night_audit.step` | `startNightAudit`, `retryNightAudit`, `executeStep` | `runAuditStep` → `executeStep` | 3 |
| imports | `import.parse` | `createImport` | `parseImport` | 3 |
| imports | `import.validate` | `startValidation` | `validateImport` | 3 |
| imports | `import.commit` | `startCommit`, `commitChunk` | `commitImport` → `commitChunk` | 3 |
| imports | `import.rollback` | `startRollback` | `rollbackImport` → `rollbackBatch` | 3 |
| channels | `ari.changed` | reservation, inventory and rate services (§7.5) | `ariChanged` → `captureChange` | 5 |
| channels | `channel.push` | `captureChange`, `resyncConnection`, `testChannel`, `pushConnection`, `channelSweep` | `channelPush` → `pushConnection` | 6 |
| channels | `channel.resync` | `channelResyncAll` | `channelResync` → `resyncConnection` | 3 |
| channels | `channel.sweep` | scheduler (every minute) | `channelSweep` → `staleConnections` | 3 |
| channels | `channel.resync_all` | scheduler (20:30 UTC) | `channelResyncAll` → `syncingConnections`, `pruneSyncLogs` | 3 |
| channels | `channel.pull` | `receiveWebhook`, `channelPullAll` | `channelPull` → `pullBookings` | 5 |
| channels | `channel.ack` | `pullBookings` | `channelAck` → `ackBookings` | 6 |
| channels | `channel.apply` | `pullBookings`, `applyNext` | `channelApply` → `applyNext` | 5 |
| channels | `channel.pull_all` | scheduler (every 2 minutes) | `channelPullAll` → `receivingConnections` | 3 |
| channels | `channel.alerts` | scheduler (every 5 minutes) | `channelAlertsJob` → `channelAlerts` | 3 |
| default | `notification` | `channelAlertsJob`, `refundBooking` | `notify` (emails the general managers) | 5 |
| default | `notification.email` | `queueBookingEmail` (confirm, rebook, pay at hotel, modify, cancel) | `sendBookingEmail` | 6 |
| payments | `payment.settled` | `settleIntent` (`finish`) | `paymentSettled` → `onPaymentSettled` | 5 |
| payments | `booking.hold_expired` | website checkout (delay 15 min), `expireHold` (not yet due) | `bookingHoldExpired` → `expireHold` | 5 |
| payments | `booking.refund` | `onPaymentSettled`, `cancelByGuest` | `bookingRefund` → `refundBooking` | 6 |
| default | `website_domain.check` | `website.domain.add`, `website.domain.check`, itself (delayed) | `websiteDomainCheck` → `runDomainCheck` | 5 |
| default | `website_domain.release` | `website.domain.remove` | `websiteDomainRelease` → `releaseDomain` | 8 |
| default | `invoice.issued` | `issueInvoice` (Nepal) | `cbmsInvoiceIssued` → `runCbmsSync` | 5 |
| default | `credit_note.issued` | `issueCreditNote` (Nepal) | `cbmsCreditNoteIssued` → `runCbmsSync` | 5 |
| default | `cbms.sync` | `runCbmsSync` (retry, delayed), `cbms.retry`, `cbms.login.save` | `cbmsSyncJob` → `runCbmsSync` | 5 |
| exports | `city_ledger.statement` | `city_ledger.statement.send` | `cityLedgerStatement` → `sendStatementEmail` | 5 |
| default | `fx.nrb_fetch` | `fx.nrb.fetch`, `group.settings.save` (backfill), `fx.nrb_all` | `fxNrbFetch` → `storeNrbRates` | 5 |
| default | `fx.nrb_all` (platform) | scheduler `fx.nrb_all:daily` | `fxNrbAll` → `nrbGroups` | 3 |
| default | `group_block.sweep` (platform) | scheduler `group_block.sweep:hourly` | `groupBlockSweep` | 3 |
| default | `group_block.release` | `groupBlockSweep` (dedupe per block) | `groupBlockRelease` → `releaseGroupBlock` | 5 |
| default | `group_block.remind` | `groupBlockSweep` (dedupe per block and business date) | `sendGroupDepositReminder` (email `deposit_reminder`) | 5 |
| default | `partner.invited` | `invitePartner` | `partnerInvited` (email `partner_invite`) | 5 |
| default | `pricing.sweep` (platform) | scheduler `pricing.sweep:hourly` | `pricingSweep` | 3 |
| default | `pricing.evaluate` | `pricingSweep` (dedupe per property and hour) | `pricingEvaluate` → `repriceIn` | 5 |

#### Reservations

```mermaid
sequenceDiagram
  autonumber
  actor U as Staff
  participant A as Action
  participant DB as Postgres
  participant W as Worker

  U->>A: book (reservation.create)
  A->>DB: createReservation: stay, nights, inventory, folio + emit reservation.created
  W->>DB: reservationCreated: nothing yet (hook for confirmation emails, Unit 10.3)
  U->>A: cancel or mark no-show
  A->>DB: endReservation: status, inventory back + emit reservation.cancelled {kind, feeMinor}
  W->>DB: reservationCancelled: postCancellationFee to window 1, taxed like its charge code
  Note over W,DB: One fee per reservation (folio unique source), and job_run dedupes the job.
```

#### Inventory horizon

```mermaid
flowchart LR
  S["scheduler 00:30 UTC<br/>and at worker start"] --> MA["inventory.materialize_all<br/>system tx: active properties"]
  MA -->|"emit, org = property's org"| M["inventory.materialize<br/>withTenant"]
  M --> EH["ensureHorizon()<br/>room_type_inventory to business date + 730"]
  RT["create room type / room<br/>(in the action)"] -->|"inline, no job"| EH
```

#### Payments (Khalti, Fonepay; Stripe and Razorpay follow the same path, §7.13)

```mermaid
sequenceDiagram
  autonumber
  actor G as Guest
  participant GW as Gateway
  participant APP as Webhook / return page
  participant DB as Postgres
  participant W as Worker

  G->>GW: pays the payment intent
  alt gateway calls back
    GW->>APP: /api/webhooks/khalti or /fonepay
    APP->>DB: withTenant: settleIntent / handleFonepayNotification, inline, no job
  else guest closed the page, no callback
    W->>DB: payments.poll (every 2 min): openIntents
    W->>DB: emit payments.verify per intent, dedupe intent:bucket
    W->>GW: verifyIntent → settleIntent asks the provider
    W->>DB: paid: payment posted to the folio, intent final
    Note over W,GW: Provider unreachable: throw, BullMQ retries.<br/>Refused credentials: return unchanged, no retry.
  end
```

#### Invoice PDFs

```mermaid
sequenceDiagram
  autonumber
  actor U as Accountant
  participant A as Action
  participant DB as Postgres
  participant W as Worker
  participant S3 as S3

  U->>A: issue invoice or credit note
  A->>DB: gap-free number, invoice rows + emit invoice.render_pdf
  W->>DB: renderInvoicePdf: load the document
  alt pdf_key already set
    W-->>W: exists, done
  else storage not configured
    W-->>W: skipped (the print view still works)
  else
    W->>W: HTML → PDF (print #0, English + amount in Nepali words)
    W->>S3: putObject org/…/invoice_pdf/{invoiceId}.pdf
    W->>DB: pdf_key set once
  end
  U->>A: download: presigned GET, 1 minute
```

#### Night audit

```mermaid
flowchart TB
  M["Manual start<br/>action night_audit.start"] --> ST["startNightAudit<br/>pre-checks clear, day → auditing<br/>run + 6 step rows"]
  T["night_audit.tick (every minute)"] -->|"property's audit time passed<br/>and day open"| SC["night_audit.scheduled"]
  SC --> SS["startScheduledAudit<br/>auto-acknowledge open pre-checks<br/>act as system"] --> ST
  ST -->|"emit step 1"| S1
  subgraph CHAIN["night_audit.step jobs, one per step, in order"]
    S1["no_shows"] --> S2["room_charges"] --> S3["journal"] --> S4["statistics"] --> S5["close_day"] --> S6["exports"]
  end
  S6 -->|"emit report.export per standard report"| RE["report.export"]
  S6 --> DONE["run succeeded<br/>night_audit.complete audited"]
  CHAIN -->|"a step throws"| F["savepoint undone<br/>step + run failed<br/>job itself succeeds"]
  F -->|"action night_audit.retry"| R["retryNightAudit<br/>emit the failed step again"] --> CHAIN
```

- Each `executeStep` locks the run (`FOR UPDATE`), skips a step already done or a run no longer pending or running, and runs the step in a savepoint. Success emits the next step in the same transaction, so the chain is strictly sequential per run without any queue grouping.
- A step failure is recorded rather than thrown, so BullMQ doesn't retry it; a person retries from the page (FR-14.4).

#### Report exports

```mermaid
sequenceDiagram
  autonumber
  actor U as Manager
  participant A as Action
  participant DB as Postgres
  participant W as Worker
  participant S3 as S3

  alt on request
    U->>A: export a report (storage required, else CONFLICT)
    A->>DB: report_export queued + emit report.export
  else night audit step exports
    W->>DB: queueAuditExports: one night_audit workbook + emit (skipped without storage)
  end
  W->>DB: renderReportExport: rows for the report and range
  W->>S3: putObject org/…/report_export/{exportId}.csv or .xlsx
  W->>DB: export ready (or failed with its error)
  U->>A: download: presigned GET, 1 minute
```

#### Imports (FR-15)

```mermaid
sequenceDiagram
  autonumber
  actor U as Admin
  participant A as Actions
  participant DB as Postgres
  participant W as Worker
  participant S3 as S3

  U->>S3: PUT file with the presigned URL from requestImportUpload
  U->>A: import.create: HEAD the object, take the (entity, property) slot
  A->>DB: batch uploaded + emit import.parse
  W->>S3: parseImport: read the file
  W->>DB: stage import_row (1,000 per insert), batch parsed, or failed with a code
  U->>A: save mapping, then check rows
  A->>DB: batch validating + emit import.validate
  W->>DB: validateImport: Zod + lookups + dry run, rows valid or invalid, batch validated
  U->>A: import.commit (permissions per entity, actor snapshot)
  A->>DB: batch committing + emit import.commit {chunk 0}, dedupe import:{batch}:0
  loop until a chunk has fewer than 200 rows
    W->>DB: commitChunk: next 200 valid rows, one savepoint each, as the actor
    W->>DB: emit import.commit {chunk n+1}, dedupe import:{batch}:{n+1}
  end
  W->>DB: batch committed with counts
  opt rollback
    U->>A: import.rollback
    A->>DB: batch rolling_back + emit import.rollback
    W->>DB: rollbackBatch: in-use check FOR UPDATE, then delete newest first, or blockers and back to committed
  end
```

#### Worker start-up, health and shutdown

```mermaid
sequenceDiagram
  autonumber
  participant P as Process
  participant DB as Postgres pool
  participant R as Redis
  participant OS as SIGTERM / SIGINT

  P->>DB: Pool(DATABASE_URL_DIRECT or DATABASE_URL, max 10)
  P->>R: ioredis (maxRetriesPerRequest null)
  P->>R: a Queue per QUEUES entry, a Worker per queue in use
  P->>R: upsertJobScheduler × 4
  P->>P: start relay loop and /healthz on WORKER_PORT (select 1 + Redis PING)
  OS->>P: signal
  P->>P: stop relay loop (wake it), close /healthz
  P->>R: await schedulers, worker.close() lets in-flight jobs finish
  P->>R: close queues, quit Redis
  P->>DB: end pool, exit 0
```

#### Where this differs from the plan above
- **No per-property group key on `night-audit`.** Every queue's Worker runs 5 jobs at once. A run stays sequential because each step emits the next, and `executeStep` locks the run row.
- **No payment-expiry tick.** Waiting intents are checked by `payments.poll` every 2 minutes. Webhooks settle inline, without a job.
- **No `purge:daily`.** `outbox` and `job_run` rows are kept; the only pruning job is `restaurant.prune_guest_attempts`. BullMQ's own copies expire (1 day done, 7 days failed).
- **The DLQ screen** is `/admin/queues` (§8.2). Dead jobs are logged at `error` and sent to Sentry when the worker has `SENTRY_DSN` (Unit 7.3).
- **Imports, payments, invoices and reports** each have their own queue, so a large import never delays a night audit.


### 8.2 Queue dashboard (`/admin/queues`)

Built ahead of Unit 7.3 (its "job dashboard with retry", FR-17.3), on the platform kernel described in §3.1 (`requirePlatform()`, `platformAction()`). Files: `src/features/platform/` (`queries.ts`, `actions.ts`, `service/broker.ts`, `service/manage.ts`, `components/`) and `src/app/[locale]/(auth)/admin/`.

```mermaid
flowchart LR
  subgraph App["Next.js app (platform staff only)"]
    Page["/admin/queues page<br/>requirePlatform()"]
    Q["queries.ts<br/>withPlatform: system tx"]
    B["service/broker.ts<br/>read-mostly BullMQ view"]
    A["actions.ts<br/>platformAction: superadmin"]
  end
  PG[("Postgres<br/>outbox · job_run")]
  R[("Redis<br/>BullMQ")]
  W["Worker<br/>relay + consumers"]
  Page --> Q --> PG
  Page --> B --> R
  A -- "retry: re-arm outbox row / reset job_run" --> PG
  A -- "retry: revive the same jobId" --> R
  A -- "run scheduler now: emit()" --> PG
  PG -- "relay" --> W
  W --> R
```

**What it shows.** Every figure is read on each render; Live mode re-renders every 5 s while the tab is visible.
- **Needs attention:** Redis unreachable; an eviction policy other than `noeviction`; a queue with waiting jobs and no worker; a paused queue; a scheduler missing from Redis; outbox rows the relay failed to hand over; the relay more than 30 s behind; dead jobs; jobs `running` with no update for 15 minutes ("stuck").
- **Redis:** ping latency, version, uptime, memory, clients and eviction policy (from `INFO`). The endpoint is shown as host:port/db, never with the password.
- **Queues:** BullMQ counts per queue (waiting, active, delayed, failed, completed) and the number of worker connections (`CLIENT LIST`; shown as "—" where a managed Redis disables it).
- **Outbox relay:** pending rows split into due, waiting (delayed) and failing (relay attempts > 0), how long the oldest due row has waited, the next delayed row, rows sent in the last hour, the p95 of `dispatched_at − available_at`, and the last relay error.
- **Schedulers:** the definitions in `src/server/schedulers.ts`, whether Redis holds each one, its next run, and its last `job_run`.
- **Topics:** every topic with its queue, attempts, and the last 24 hours of `job_run` by status.
- **Inspector:** `job_run` rows (newest change first) or pending `outbox` rows (relay order), filtered by status or state, topic, org and text (key, payload, error), with keyset paging. A row opens a side sheet with its payload, result and error. Filters live in the URL.

**What a superadmin can change.** Support sees everything but changes nothing. Every change is audited.
- **Retry** (failed or dead `job_run`, one or up to 50): the job runs again under the **same** idempotency key, so `job_run` still guarantees one success. With the `job_run` row locked (a worker that picks the job up waits for the commit):
  1. If Redis still holds the job, it is revived in place: a failed job goes back to waiting (`job.retry` with its attempts reset), a delayed retry is promoted.
  2. If Redis no longer holds it (BullMQ keeps failed jobs 7 days), the outbox row is re-armed (`dispatched_at` null, due now) and the relay sends it again with the same jobId.
  3. If neither holds it (a scheduler occurrence older than 7 days; scheduler runs have no outbox row), nothing changes and the outcome is `gone`: use Run now instead.

  In cases 1 and 2, `job_run` returns to `failed` with 0 attempts, so the job gets its full attempt budget. A retry is refused while Redis is unreachable. Re-arming alone would not work then: BullMQ ignores an add for a jobId it still holds as failed.
- **Run now** (a scheduler): emits the scheduler's topic through the outbox as a platform event, with a per-minute dedupe key, so a double click queues one run.
- **Dispatch now** (waiting or failing outbox rows): sets `available_at = now()`. A row the relay still can't send backs off again from its attempt count.

**The rule it keeps.** The app still never calls `queue.add` (ADR-017): "Run now" goes through `emit()`, and a retry either revives a job Redis already holds or hands the row back to the relay. The app's Redis connection (`REDIS_URL` in `Env.ts`, same default as the worker) is opened only by this page, lazily, with no offline queue and 2.5 s timeouts, so a Redis outage degrades the page instead of hanging it. `bullmq` and `ioredis` are `serverExternalPackages`.

**Changed with it.**
- `SCHEDULERS` and `jobOptions()` moved from `src/workers/index.ts` to `src/server/schedulers.ts`. Scheduler occurrences now get the same `removeOnComplete`/`removeOnFail` ages as relayed jobs. Before, they had none, so completed `night_audit.tick` runs (1,440 a day) piled up in Redis.

**For later (not built).**
- **Purging.** `outbox` and `job_run` grow forever (no `purge:daily`, §8.1). The dashboard's totals and the "sent in the last hour" figure scan them; add the purge, and an index on `job_run (status, updated_at)` if the totals slow down.
- **An alert outside Sentry** (for example a Better Stack monitor on the dead-job count). Sentry for dead jobs is built (§8).
- **Granting a platform role:** set `{"platformRole": "superadmin"}` (or `"support"`) in the user's public metadata in the Clerk dashboard. There is no UI for it.
- **Pause/resume a queue** and **remove a job** are deliberately absent; add them as superadmin actions with audit if needed.
- **The worker's own `/healthz`** (port 8081) isn't polled by the app; the worker count per queue stands in for it.

---

### 8.3 Admin overview and storage settings (`/admin`, `/admin/settings/storage`)

The admin pages share one layout: the app's workspace sidebar (Platform: Overview, Queues; Tenants: Organizations, Users, Audit log; Settings: Storage), shown per permission.

- **Overview (`/admin`, `platform.settings.read`):** `adminOverview()` in `src/features/platform/adminQueries.ts`.
  - Counts: hotel groups (and suspended), active properties, members, in-house stays.
  - Systems: the active storage target and its last test, Redis, workers, outbox lag, dead jobs, `ENCRYPTION_KEY`, the Clerk webhook secret and the last mirror change.
  - Business-date drift: active properties whose business date is ahead of the calendar, or more than a day behind it.
  - `overviewAlerts()` (`components/adminWords.ts`) turns these into an ordered "Needs attention" list, each item linking to its fix.
- **Action catalog (on `/admin`):** every `action()`, `platformAction()` and `guestAction()`, and every other function a `'use server'` file exports, for debugging. Each entry shows its kind, scope, permission and the roles that hold it, whether retries are idempotent, its input fields after Zod (from the type checker) and its source location, with a link to its audit entries.
  - `src/features/platform/actionCatalogSource.ts` builds `actionCatalog.json` from the source with the TypeScript compiler; `npm run gen:actions` writes it. `actionCatalog.test.ts` fails when the JSON is stale, or when an action lacks its one-line description in `AdminActionDocs` (en and ne, keyed by action id; `check:i18n` skips that namespace because the keys are looked up dynamically).
- **Storage (`/admin/settings/storage`):** the targets of ADR-027.
  - Support reads it. Superadmin adds and edits targets (the secret is write-only; blank keeps it), runs a connection test, activates a target or the env bucket, applies CORS, and deletes targets.
  - The connection test (`service/storageProbe.ts`) does a PUT, a HEAD, a presigned PUT through `fetch` (as browsers do) and a DELETE, and records which step failed.
  - Only a target whose last test passed can be activated. Changing its location or keys clears the test.
  - A target that holds files (counted over registration and guest ID scans, invoice PDFs, import batches and report exports) keeps its provider, endpoint, region and bucket, and can't be deleted. The active target can't be deleted either.
  - Every change is a `platformAction` (audited as `storage.target_*`). A successful save, activation or delete refreshes the storage snapshot in this process; other processes pick it up within 30 s.

### 8.4 Tenants, users and the audit log (`/admin/organizations`, `/admin/users`, `/admin/audit`)

Reads are in `src/features/platform/tenantQueries.ts` (through `withPlatform`); filters and types in `tenantModel.ts`. Support and superadmin read (`platform.tenant.read`, `platform.audit.read`) and may impersonate (`platform.tenant.impersonate`); only superadmin changes a group (`platform.tenant.manage`).

- **Paging:** keyset, 50 rows. The cursor is `"<timestamptz text>|<id>"`, compared as a row value `(at, id) < (cursor)`. The time is Postgres's own text, not a JS `Date`, which stops at milliseconds and would skip rows between pages. Search is `ILIKE` with `%`, `_` and `\` escaped. Filters are a GET form, so a view is a shareable link.
- **Organizations:** search by name, slug or Clerk id, filter by status. The detail page shows each property's business date against the calendar date in its timezone (ahead, or behind), active rooms and in-house stays; members with their Clerk role and property roles; its plan, billing status and trial or period end with usage against the plan's limits; its latest 10 failed or dead `job_run` rows (linking to `/admin/queues?org=…`); and the latest audit entries about the group (its own, and platform entries whose entity is the organization).
- **Users:** `org_member` across groups, one row per Clerk user with every membership. The person view adds property roles and the entries they made.
- **Audit log:** every `audit_log` row, filtered by organization, actor, action prefix, outcome, actor type and UTC days. Each entry opens its before/after JSON in a side sheet.
- **Actions** (`tenantActions.ts`, `platformAction`, audited as platform entries with `entity_type = 'organization'`):
  - `tenant.suspend` (with a reason, 3–500 characters) and `tenant.reactivate` lock the row and refuse a state that has already changed (`CONFLICT`).
  - `tenant.resync_clerk` reads Clerk with `loadClerkSnapshot()` in `platformAction`'s `prepare` step, outside the transaction, then replays it with `applyClerkSnapshot()`, as the tenant's own "Sync from Clerk" does.
  - `tenant.change_subscription` (`service/subscriptions.ts`) sets plan, status and period end together. The end is a Nepal date stored as its last second (`23:59:59` Asia/Kathmandu); a trialing or active period can't end before today. A plan below current usage is allowed (nothing is removed; additions are refused by §8.5's limits), and the result lists the limits now exceeded. A group without a subscription row gets one. The sheet warns before saving.
  - `tenant.extend_trial` adds 1–90 days to a trialing subscription, from its end or from now if it has passed; any other status is `CONFLICT`.
  - `tenant.impersonate` (support and superadmin; `service/impersonation.ts`) needs a reason (10–500 characters) and an active member of a group that isn't deleted, never yourself. It writes the audit row first, then asks Clerk for an actor token (`actorTokens.create`, `act.sub` = the support user, link valid 10 minutes, session capped at 60). If Clerk refuses (impersonation must be enabled on the Clerk instance), the transaction rolls back and nothing is recorded. The one-time link is shown once in the side sheet and never stored; support opens it in a private window.
- **Impersonated sessions:** `requireTenant()` sets `impersonatorUserId` from the session's `act.sub`; `action()` records it on every audit row and refuses `BLOCKED_WHILE_IMPERSONATING` (§5.3); `/admin` returns 404 in that session. The workspace shell (`dashboard/Workspace.tsx`) pins `ImpersonationBanner` to the bottom of every staff page: whose account it is, what is blocked, and **End session** (Clerk sign-out).
- **Suspension:** `assertOrgActive()` (`src/server/suspension.ts`) runs in the transaction of every `action()` and `guestAction()` before the handler and throws `TENANT_SUSPENDED`. Reads, sign-in and scheduled jobs keep working; the workspace shows a read-only banner (`isOrgSuspended()`). The Clerk webhook never touches `status`.

### 8.5 Plans, limits and the billing page (Unit 7.1, FR-16.1–16.3, ADR-016)

- **Plans** (migration 0081, monthly NPR): Starter (1 property, 20 rooms, NPR 2,500), Professional (3, 150, NPR 7,500) and Group (no limits, NPR 20,000). The prices are placeholders until StayFlo sets its own; change them with a migration, not by hand.
- **Trial:** the `AFTER INSERT` trigger `organization_start_trial` (`stayflo_start_trial()`, `SECURITY DEFINER`) starts a 30-day Professional trial for every organization row, whichever path inserts it: the Clerk webhook, the admin re-sync, or property creation's placeholder (which runs as `stayflo_app`). Organizations that existed before 0081 got the same trial when it ran. A trial that ends changes nothing by itself; a superadmin extends it, moves the group to a paid status (§8.4) or suspends it.
- **Subscription status is billing state only.** *Deviation from the first plan (and PRD FR-16.2 before this unit), which listed `suspended` as a subscription status:* suspension stays on `organization.status`, which `assertOrgActive()` already checks (§8.4), so there is one switch for read-only, not two that can disagree.
- **Limits** (`src/server/planLimits.ts`): `assertWithinLimits(tx, orgId, { properties?, rooms? })` counts active properties, and active rooms of active properties, across the group, and refuses with `PLAN_LIMIT` (`fieldErrors.plan` names the limits) when the addition would go over. It first takes `pg_advisory_xact_lock(hashtext('plan_limits:' || org))`, so two creations at once can't both take the last slot. Called by `createProperty`, `setPropertyActive` on reactivation (`assertCanReactivateProperty`, which also brings the property's rooms back into the count), `createRoom` (so room imports too, reported as `plan_limit`), `bulkAddRooms` and `setRoomActive` on reactivation. Deactivating never checks. A group without a subscription row has no limits.
- **`BillingProvider`** (`features/platform/service/billing.ts`): `upgradePath()` tells the billing page where to send a group that wants to pay or change plan. `manual` sends it to StayFlo support by email, paying by bank transfer or Fonepay. Groups outside Nepal subscribe through StayFlo's Stripe instead when it is configured (Unit 12.4, §7.13, ADR-040); the page then offers Checkout or Stripe's portal.
- **Billing page** `/dashboard/billing` (`org.billing.manage`, so org admins only; others see a no-access message): the plan, its status and the trial or period end (with BS), the monthly price, usage meters for properties and rooms (amber at the limit, red past it after a downgrade), the plans side by side, and the payment instructions. Read-only: plan changes and trial extensions are made by StayFlo in `/admin` (§8.4).

### 8.6 Setup wizard (Unit 7.2, FR-1.1, FR-1.3)

- **Route** `/dashboard/setup` (group-level, so `setup` is a reserved property slug). `?property=<slug>` picks the property; without it, the newest active property an org admin hasn't finished (`pendingSetupSlug`), else the property step. Steps: property details → room types → rooms → base rate → taxes review → ready (offers the CSV imports, §7.2).
- **Ways in:** Clerk's org creation (`afterCreateOrganizationUrl`), `/dashboard` for an org admin with no properties, the properties page's create form (it continues into the wizard), and a banner on an unfinished property's home for those with `property.settings.manage`.
- **Progress comes from the data, not a stored step** (`features/onboarding/service/setup.ts`): an active room type, an active room, a price on the business date for every active room type on the property's first active base plan, and `property.onboarded_at`. So the wizard resumes wherever the hotel stopped, including after setting things up on the regular pages, and a room type added later reopens the base rate step until it has a price. A done step can be opened again; a later one can't be skipped to.
- **Writes:** the property, room type and bulk room steps call the existing actions (plan limits included, §8.5). `onboarding.set_base_rate` (`rates.manage`) creates `BAR` (EP, free cancellation until a day before, first night's fee) when there is no base plan, then sets one price per room type from the business date to the horizon through the rate grid's `setPrices`. `onboarding.complete` (`property.settings.manage`) confirms the taxes review: refused with `CONFLICT` until the earlier steps are done or when already confirmed, and sets `onboarded_at`. The wizard needs `property.settings.manage`, `inventory.manage` and `rates.manage` (org admins and general managers).
- **Existing properties:** migration 0083 counts a property with an active room as set up, so only properties without rooms get the banner.

### 8.7 White-label branding (Unit 7.4)

- **Data:** `organization.branding` (jsonb): `logoKey`, `primaryColor`, `invoiceFooter`. Pure rules in `features/tenancy/brandingModel.ts`, shared by the form and the service.
- **Permission:** `org.branding.manage`, org admins only. *Deviation from the plan:* a new permission rather than `property.settings.manage`, because general managers work per property and branding is group-wide (PRD §3).
- **Page** `/dashboard/branding` (`branding` is a reserved property slug): logo, colour and footer, saved together by `branding.update`, with a preview of the top of a printed invoice. Without permission it shows a no-access message.
- **Logo:** upload kind `org_logo` (PNG, JPEG or WebP, up to 1 MB; no SVG, which can carry script), key `org/{org}/org_logo/<uuid>.<ext>`. The browser PUTs it through `requestLogoUpload` (a presigned URL, like imports); `branding.update` then checks the key is the group's own, the object exists and its first bytes match the declared type (`sniffImage`). The object stays private:
  - documents inline it as a data URI (`loadPrintBranding`), so the PDF renderer needs no network;
  - the app header and registration card load it from `/dashboard/branding/logo?v=<hash of key>`, a route that reads it for a signed-in member of the group and serves the sniffed type with `nosniff`, a `default-src 'none'` CSP and a one-day private cache (a new logo is a new URL).
- **Colour:** `#rrggbb` with at least 4.5:1 contrast on white, because it is printed as text (the hotel's name) and as the header rule. *Deviation:* it is used on paper only (invoices, credit notes, PDFs, registration cards), never in the staff UI, where DESIGN.md keeps colour for state (The One Red Pen Rule). The dashboard header shows the group's logo in place of the StayFlo mark.
- **Invoices:** branding is read when a document is rendered (print view and the PDF job), not snapshotted into the append-only `invoice` row: the legal content (seller, buyer, lines, totals) stays frozen, while a reprint shows the current logo. An archived PDF keeps the branding of the day it was rendered. A logo that can't be read is left out rather than failing the document; the renderer accepts only a raster data URI and a hex colour.

## 9. Cross-cutting concerns

| Concern | Approach |
|---|---|
| **Time & business date** | Each property has an IANA `timezone` (Kathmandu is UTC+05:45; tests cover non-hour offsets). The *business date* is independent of the wall clock and advances only through night audit. "Today" in hotel logic always means `property.current_business_date`, never `new Date()`. Server code converts with the built-in `Intl.DateTimeFormat` and the property's `timeZone` (`src/utils/BusinessDate.ts`); no time-zone library is installed (`Temporal` once stable). |
| **Bikram Sambat (BS)** | Stored in AD only. `src/utils/nepali-date.ts` converts AD ↔ BS with the month-length table in `nepali-date-data.ts`. The table covers **BS 2000–2090** (AD 1943-04-14 to 2034-04-13) and was taken from two npm packages that agree on every month (`bikram-sambat`, `nepali-date-converter`); a third agrees up to 2083. **BS 2084–2090 are projections**: the official panchang isn't published that far ahead, and the sources disagree. Verify those rows as each year's calendar is published, and extend the table then. Outside the range, conversion throws `RangeError` and `<DualDate>` shows AD only. It's unit-tested against 37 known pairs, including historical anchors, plus a round trip of every day in the table. UI shows BS alongside AD (`<DualDate>`) where `fiscal_calendar = 'nepal'`. Invoices print both. |
| **Fiscal year** | Nepal FY runs Shrawan 1 – Ashadh end (mid-July to mid-July), labelled `2082/83`. `fiscalYearOf(calendar, businessDate)` (`src/utils/fiscal-year.ts`) returns `{ label, start, end }` and drives invoice series and reports. April FY (India) runs 1 April – 31 March, labelled `2026-27`. Gregorian FY is the calendar year, labelled `2026`. |
| **Money** | `src/utils/money.ts`: bigint minor units. `toMinor(decimalString, currency)` and `toDecimalString()` are exact. `percentOf(amount, bps)` and `divRoundHalfUp()` round **half away from zero**, so a reversal's tax mirrors the original's. `allocate(total, weights)` splits by largest remainder and always sums to the total. `formatMoney(minor, currency, 'en' \| 'ne')` uses lakh/crore grouping for NPR, INR, BDT and PKR and thousands for every other currency, `₹` for INR, and Devanagari digits in Nepali. It's deliberately **not Intl**: browsers without Nepali locale data (for example Playwright's Chromium) fall back to Western formatting, and server, browser and invoices must agree. `formatAd()` follows the same rule. ESLint bans `parseFloat`, `Number()` and `toFixed()` in `utils/money.ts` and `features/{rates,folio,payments,accounting,invoicing,night-audit}`. |
| **Concurrency** | DB constraints (§6.4). Optimistic `version` on `reservation` and `folio`. `action()` retries on serialization failures and deadlocks. Concurrency tests run against **real multi-connection Postgres** (CI service container), because in-process PGlite is single-connection. |
| **Idempotency** | Action-level `idempotency_key`. Webhook-level `unique(provider, provider_ref)`. Job-level `job_run`. Night-audit posting-level `reservation_night.posted_posting_id`. |
| **Payments** | `PaymentProvider` interface (`features/payments/providers/`): `currencies`, `minimum(currency)`, `initiate(intent) → paymentUrl and/or qrPayload`, `lookup(intent) → status`, optional `refund()` (Khalti, Stripe and Razorpay have one; Fonepay doesn't). `gatewaysFor(currency)` offers only the gateways that take the property's currency: Khalti and Fonepay for NPR, Razorpay for INR, Stripe for most other major currencies (ADR-040). Callbacks and webhooks are **never trusted on their own**: the server always calls the provider's lookup (Khalti `lookup`, Fonepay verification, the Stripe Checkout session, the Razorpay payment link) before posting a payment. Each property uses its own merchant account; the credentials are stored encrypted (see below). |
| **Secrets per tenant** | Provider credentials live in `property_secret` (`ciphertext`, `key_version`), encrypted with AES-256-GCM using an `ENCRYPTION_KEY` env var (rotatable by `key_version`). They are never returned to the client. |
| **Security** | CSRF: Server Actions are same-origin by design. Webhooks are verified: Clerk (svix), Fonepay (HMAC-SHA512), Stripe (`Stripe-Signature`, HMAC-SHA256 with a five-minute window), Razorpay (HMAC-SHA256), Channex (its webhook secret), each under the property's own secret (StayFlo's for the billing webhook); Khalti's return is checked by lookup only. Rate limiting: the hotel websites' public searches use a fixed window in Redis (`src/server/rateLimit.ts`), which fails open (ADR-031); the guest QR pages count `guest_access_attempt` rows in Postgres (§7.4), because they check a secret. *Not built:* a limiter for webhooks and auth-sensitive staff actions. File uploads: MIME and size limits, private bucket. PII: access to `guest.id_doc_*`, passport and visa fields is gated by `guest.pii.read` and audit-logged. Impersonation blocks destructive financial actions. |
| **Observability** | LogTape structured logs with `requestId`, `orgId`, `propertyId`, `userId`, `jobId`. Sentry tags on the same keys. The worker reports job duration and failure counts. Health endpoints: the worker's own HTTP `/healthz` (DB + Redis ping). *Not built:* an app `/api/health` route; the admin overview (§8.3) shows system health instead. Checkly runs `tests/e2e/*.check.e2e.ts` on a schedule; today that is a homepage check (`Sanity.check.e2e.ts`). *Not built:* sign-in and smoke-booking checks. Tracing: every request in development (Spotlight), 10 % in production (`tracesSampleRate` in `src/instrumentation.ts` and `instrumentation-client.ts`). A **request-volume alert** in Sentry (configured in Sentry, not in code) catches a page that calls the server in a loop, which no error reports: a Throughput metric alert on production `http.server` transactions, warning above 150 and critical above 300 in 5 minutes (sampled, so about 1,500 and 3,000 real requests at 10 %); tune once normal traffic is known. Development sends nothing to Sentry unless `NEXT_PUBLIC_SENTRY_DSN` is set there; use Spotlight. |
| **i18n** | next-intl with `en` (source) and `ne`. All UI copy is in `src/locales`. Clerk UI uses `enUS` for `ne` (no Clerk Nepali pack). Nothing Nepali is formatted with Intl's own `ne` data: Node has it and many browsers don't, so server HTML and the hydrated page would differ. Counts in messages use `{n, number, count}` (`src/libs/I18nFormats.ts`: Devanagari digits, no grouping, in Nepali); components use `formatAd()`, `formatInstant()` (24-hour times) and `formatCount()` from `utils/nepali-date.ts`, and `formatMoney()`. `I18nFormats.test.tsx` and `.node.test.ts` check that browser and Node agree. |
| **Testing** | Unit: pure functions (tax, money, BS, permissions, quote). Integration (`*.int.test.ts`, Vitest project `integration`): services against in-process PGlite with btree_gist and the migrations applied, one fresh DB per file via `createTestDb()` in `tests/support/db.ts`, with `resetDb()` between tests. Concurrency (`*.pg.test.ts`, project `pg`): real Postgres at `TEST_PG_URL`, from `docker compose up -d postgres` locally and a service container in CI; skipped when unset. UI: Vitest browser mode. E2E: Playwright flows (book → check-in → post → check-out → audit). |
| **Performance budgets** | Tape chart: 200 rooms × 31 days in one query set < 300 ms server time (gist range index on `room_assignment.stay`, `reservation.stay`). Rate grid: 20 types × 5 plans × 90 days paginated by date window. Night audit: 200 in-house rooms < 60 s (PRD §5). |

---

## 10. Architecture Decision Records

Format: **Context → Decision → Consequences → Alternatives rejected.**

### ADR-001 MVP scope: operational PMS core
- **Context:** Seven domains is years of work. Hotels can't adopt a PMS without front desk, folios and night audit.
- **Decision:** The MVP is tenancy, properties, RBAC, inventory/rates, reservations/tape chart, front desk, housekeeping/maintenance (basic), folios/payments/ledger/invoices/night audit, room-service dining (menu, guest QR ordering, KOT, billing on delivery; added after P4, ADR-026), the CSV migration engine, SaaS plans and super-admin. Distribution (OTA, direct booking site) is Phase 2. Full POS (outlets, tables, bar tabs, walk-in billing), recipe/inventory costing, HR, CRM and the public API are Phase 3.
- **Consequences:** The MVP is sellable to independent hotels and small groups that use OTA extranets manually. Schema hooks such as `reservation.source/channel_ref` and `organization.slug` keep Phase 2 cheap.
- **Rejected:** a thin PMS without finance (a retrofit is costly), and including a channel manager (highest integration risk).
- **Update (after P8):** with the MVP built, the channel manager is the Phase 2 priority (P9). The risk that kept it out is handled by ADR-030 and the design in §7.5: one aggregator, a provider seam with a fake adapter for tests, and OTA bookings that go through the same database guarantees as every other booking.

### ADR-002 Tenant = Clerk organization = hotel group; properties are rows
- **Context:** Groups run multiple hotels with shared staff and guests.
- **Decision:** One Clerk org per group. A `property` table sits under the org. Operational rows carry `org_id` + `property_id`. Guests, staff and templates are org-level.
- **Consequences:** Cross-property guest history and group reporting come naturally. Property access needs an app-level grant model (ADR-003).
- **Rejected:** org-per-property (makes group reporting and shared staff awkward), and strict per-property silos (no shared guest profiles).

### ADR-003 Hybrid RBAC
- **Decision:** Clerk org roles are coarse (`org:admin`, `org:member`). Per-property roles live in `property_member`. The role → permission matrix is in code.
- **Consequences:** Roles can be scoped per property without Clerk plan limits. Permissions are versioned and tested with the code. Changing a matrix needs a deploy (acceptable). Custom tenant-defined roles are Phase 3.
- **Rejected:** Clerk-only custom roles (can't scope to a property), and fully in-app roles (duplicates Clerk's org admin semantics).

### ADR-004 Isolation: scoped repositories + Postgres RLS backstop
- **Decision:** Every query goes through `withTenant()`, which sets `app.org_id` and `SET LOCAL ROLE stayflo_app`. RLS policies are on `org_id`, with `ENABLE ROW LEVEL SECURITY`.
- **Revised in Unit 0.4 — no `FORCE`:** FORCE would also apply RLS to the table owner. In production the app connects as the owner role of a managed Postgres, so `withSystem()` (Clerk mirror, outbox relay, platform admin) would see no rows unless the role had `BYPASSRLS`, which managed providers don't guarantee (ADR-028). Tenant transactions always run as the non-owner `stayflo_app`, which RLS covers without FORCE. The owner bypass is therefore exactly `withSystem()`, and it is lint-restricted.
- **Consequences:** A missing `where org_id` filter fails closed. The per-transaction GUC is compatible with PgBouncer transaction pooling. Small overhead (two statements per tx). The system context (`withSystem`) is lint-restricted.
- **Rejected:** app-only scoping (one bug away from a leak), and schema-per-tenant (migration and ops burden).

### ADR-005 Double booking: inventory counters + exclusion constraint
- **Decision:** `room_type_inventory` counters guarded by a CHECK constraint and conditional update, plus a gist `EXCLUDE` on `room_assignment` (needs `btree_gist`). OOO blocks share the exclusion table.
- **Consequences:** Correctness holds under any code path, including imports and OTA sync (§7.5). It needs the inventory materialization job and the btree_gist extension (migration `0002_enable-btree-gist`).
- **Verified (Unit 0.2):** PGlite 0.5.3 loads `btree_gist` 1.8 (`pglite-server -e btree_gist`, and in-process via `@electric-sql/pglite/contrib/btree_gist`). The same EXCLUDE as `room_assignment` rejects overlaps with `23P01`, allows back-to-back stays and ignores released rows (`tests/integration/btree-gist.int.test.ts`). On Postgres 16, two concurrent transactions booking overlapping nights leave exactly one committed (`btree-gist.pg.test.ts`). PGlite was then enough for local dev too; local dev later moved to the Docker Compose Postgres (`stayflo_dev`, §2.1) for real multi-connection behaviour, and PGlite remains for `build-local`, e2e and integration tests.
- **Rejected:** room-level only (can't sell by type), and app-level locks only (fragile).

### ADR-006 Overbooking allowance per room type/date
- **Decision:** `overbook_allowance` defaults to 0 and is editable by revenue manager/GM. Room-level assignment stays strict.
- **Consequences:** Overbooked reservations are visible as unassigned on the tape chart.

### ADR-007 Rate model: plan × room type × date grid with derivation and restrictions
- **Decision:** Base plans store per-date prices. Derived plans compute from their parent (± % or amount). Restrictions are LOS/CTA/CTD/stop-sell. Nightly amounts are **snapshotted** at booking.
- **Consequences:** Future price changes don't alter existing bookings. The same model maps 1:1 to OTA ARI (§7.5, Unit 9.3).
- **Rejected:** seasonal tables or a flat rate (insufficient for revenue management and OTA parity).

### ADR-008 Append-only ledger with reversals; day locking via night audit
- **Decision:** Postings, payments, journal entries and lines, and the audit log are insert-only (triggers + grants). Corrections are reversals with a reason. Postings are allowed only on the current business date.
- **Consequences:** Strong audit trail, IRD-friendly. UX must explain "reverse and re-post". A hash chain is deferred (ADR-014 covers compliance).
- **Rejected:** editable-until-audit (weak audit trail).

### ADR-009 Money as bigint minor units; one base currency per property
- **Decision:** All amounts are `bigint` minor units with a currency. Each property has one base currency, chosen at creation from its market's default (NPR in Nepal, INR in India; ADR-029). The app sends it explicitly; the DB column default `NPR` is only for rows written outside the app. Foreign-currency payments store the original amount + FX rate. Group consolidation converts at report time from the `fx_rate` table, without revaluation entries (Unit 11.4, ADR-036).
- **Rejected:** a full multi-currency ledger in MVP (revaluation complexity), and a single currency per tenant (blocks cross-border groups).

### ADR-010 Configurable, compound-capable tax engine
- **Decision:** `tax_code` (percent/fixed, inclusive/exclusive, compound order, validity) + `tax_rule` (charge code mapping, slabs). Taxes post as separate lines linked to the base posting.
- **Consequences:** Supports Nepal's service charge + VAT-on-service-charge, Indian GST slabs, and city/tourism taxes. It is a pure function with exhaustive unit tests.
- **Rejected:** a flat % per charge (can't express compounding or slabs), and an external tax engine (cost, latency, no Nepal coverage).

### ADR-011 Split folios with routing rules
- **Decision:** Multiple folio windows per reservation and routing rules by category or charge code. City ledger/AR is Unit 11.3. *Built in Unit 11.3 (§7.8, ADR-035).*

### ADR-012 Payment provider abstraction; Khalti + Fonepay first
- **Context:** Stripe doesn't onboard Nepal merchants. Nepali hotels use wallets, QR and card terminals.
- **Decision:** A `PaymentProvider` interface with Khalti (ePayment) and Fonepay dynamic QR adapters. Terminal, cash and bank payments are recorded manually. Payment state lives in `payment_intent`. Only a verified success creates a ledger `payment`.
- **Consequences:** A Stripe adapter can be added for non-Nepal tenants without schema change. Credentials are stored encrypted per property.
- **Extended by ADR-040 (Unit 12.4):** Stripe and Razorpay adapters, on each hotel's own account, offered by currency.

### ADR-013 Gap-free invoice numbering per property and fiscal year
- **Decision:** An `invoice_sequence` row is locked `FOR UPDATE` and incremented in the same tx as the invoice insert. Series are per Nepal fiscal year. There are credit notes, never voids. Print count is tracked.
- **Consequences:** Invoice issuance serializes per property (fine at hotel volumes).

### ADR-014 Design for IRD/CBMS; sync in Phase 2
- **Decision:** The MVP meets the structural IRD requirements: sequential numbers, no deletion, audit logs, buyer PAN, print counts, and BS dates on invoices. CBMS real-time sync becomes an outbox consumer (`invoice.issued → cbms.sync`) in Unit 11.1, followed by software certification. *Built in Unit 11.1 (§7.7, ADR-034).*

### ADR-015 Store AD; display BS; Nepal fiscal year
- **Decision:** All persisted dates are Gregorian. BS is presentation only, through a tested conversion table. Fiscal year logic is configurable per property (`nepal` | `gregorian`).
- **Rejected:** storing BS (breaks Postgres date math and range types).

### ADR-016 SaaS billing manual in MVP behind a BillingProvider seam
- **Context:** StayFlo's own entity and customers are Nepal-first. Stripe Billing isn't available locally.
- **Decision:** `plan` + `subscription` tables, limits enforced in services, and status managed by super-admin (local invoicing, bank, Fonepay). A `BillingProvider` interface keeps room for Stripe Billing later. *(This supersedes the initial Stripe Billing preference.)*
- **Amended by ADR-040 (Unit 12.4):** groups outside Nepal subscribe through StayFlo's Stripe; Nepal stays manual.

### ADR-017 Async: BullMQ worker container + transactional outbox
- **Decision:** Next.js stays on Vercel. A separate Node worker container (Railway/Fly) runs BullMQ against managed TCP Redis. All enqueues go through the `outbox` table, written in the business tx and relayed with `jobId = outbox.id`. Handlers are idempotent via `job_run`.
- **Consequences:** No lost or phantom jobs. Redis is disposable. Two deploy targets. Unit 0.7 adds a docker-compose Redis for local dev.
- **Rejected:** enqueue-after-commit (lost jobs on crash), a Postgres queue (pg-boss) (would change the stated stack, though it remains a viable fallback), and serverless queues (no long-running night audit).

### ADR-018 Night audit: manual-first, scheduled fallback, resumable steps
- **Decision:** It runs from the UI after pre-checks, or automatically at `property.night_audit_time`. There is one run per property per business date. Steps are idempotent and recorded. The business date advances only in the final atomic step.
- **Consequences:** A failed audit can be resumed safely. The day stays in `auditing` (new postings blocked) until it completes or support intervenes.

### ADR-019 Import engine: staged, validated, chunked, batch-tagged rollback
- **Decision:** Upload → map (saved templates) → stage (`import_row`) → validate (Zod + dry run) → commit via domain services in chunks → rollback by `import_batch_id` when the rows are unreferenced.
- **Consequences:** Imports respect every invariant. Rollback can be blocked once operations have touched the data, which is intentional. Menu items follow the same path; a menu item on any kitchen order blocks its batch's rollback.

### ADR-020 Super-admin area + audited Clerk impersonation
- **Decision:** `/[locale]/admin` sits outside the tenant guard and is gated by Clerk `publicMetadata.platformRole`. Support uses Clerk impersonation with a reason. Every write records `impersonator_user_id`. Destructive financial actions are blocked while impersonating.
- *As built (Unit 7.3):* the link is a Clerk actor token created by `tenant.impersonate` after its audit row (10-minute link, 60-minute session), and a banner pinned to every staff page ends the session. Requires impersonation to be enabled on the Clerk instance (§8.4).

### ADR-021 Server Actions via a single `action()` factory; route handlers only at the edges
- **Decision:** Internal mutations are typed Server Actions built by `action()` (auth → tenant → permission → Zod → service → tx → audit → outbox). Route handlers are used for webhooks and the Phase-3 public `/api/v1`.
- **Consequences:** One place enforces security and idempotency. The public API later reuses the same services.
- **Rejected:** oRPC/tRPC (an extra layer for now), and REST everywhere (more boilerplate, loses RSC ergonomics).

### ADR-022 Property in the URL (`/dashboard/[propertySlug]/…`); last-used property in a cookie
- **Context:** Staff often keep two properties open in separate tabs.
- **Decision:** The active property comes from the URL segment, validated against grants on every request. A cookie only remembers the default redirect target. It's set in `proxy.ts`, scoped to the org, and checked against the user's accessible properties before the redirect (§3.1).
- **Rejected:** cookie-only active property (cross-tab confusion, risk of posting to the wrong hotel).

### ADR-023 Locales: English + Nepali
- **Decision:** `en` is the source and `ne` is maintained alongside it. The boilerplate's `fr` is removed. Clerk falls back to `enUS` for `ne`.

### ADR-024 Boilerplate cleanup overrides the saas-builder skill heuristics
- **Decision:** Remove the demo badge, todo table, sponsors and placeholder pricing. Use `org_id`/`property_id` scoping instead of the skill's single `ownerId` heuristic. The `skills/saas-builder` rules apply to upstream demos, not to this product.

### ADR-025 UI work follows a pinned design-skill workflow
- **Context:** P1 starts the first real staff screens. Without a shared standard, generated UI drifts towards generic templates: gradients, heavy cards and inconsistent density.
- **Decision:**
  - Four third-party Claude Code skills are vendored in `.claude/skills/` and pinned in `skills-lock.json`:
    - `impeccable` (pbakaus/impeccable v4.13.1).
    - `emil-design-eng` and `apple-design` (emilkowalski/skills).
    - `design-taste-frontend` (Leonxlnx/taste-skill 2.5.1).
  - Product context lives in `PRODUCT.md`, and later the visual system in `DESIGN.md` (impeccable's files).
  - CLAUDE.md's "Frontend & UI design workflow" sets the house visual rules. Staff screens are impeccable's *Operate* mode. `design-taste-frontend` is a marketing-site skill, so it applies to marketing pages only (Unit 7.5 and the hotel website templates, Unit 10.1). The guest QR menu (Unit 5.3) is a task screen on a phone, so it is *Operate* mode, not taste-skill.
  - Every UI unit ends with `/impeccable audit` and `/impeccable polish`.
  - A project `PreToolUse` hook (`.claude/hooks/ui-design-reminder.mjs`) reminds the agent of this before UI file edits.
- **Consequences:**
  - House rules in CLAUDE.md override skill advice (e.g. `apple-design`'s scroll-edge fades and depth shadows; taste-skill's palettes and hero motion).
  - The vendored skills are excluded from ESLint and knip.
  - impeccable downloads a SHA-256-verified engine binary on first use and collects anonymous usage data unless opted out (`impeccable telemetry off`).
  - Update skills deliberately (`npx skills update`) and review the diff, since they run with full agent permissions.

### ADR-026 Public guest ordering and kitchen billing
- **Context:** Room service joins the MVP (PRD M20). Guests order from a QR code in the room and have no Clerk account. Every other mutation is an `action()` that starts from a Clerk session, and `withSystem()` is restricted to the outbox relay, the Clerk webhook and platform admin. Kitchen orders must end up on the folio with the same taxes, routing and immutability as any posting.
- **Decision:**
  - The guest page lives at `/[locale]/r/[token]`, outside `isProtectedRoute` in `proxy.ts`, so Clerk never runs there. next-intl still handles the locale.
  - The token is resolved by `stayflo_resolve_room_qr(token)`, a `SECURITY DEFINER` SQL function granted to `stayflo_app` that returns only the org, property and room of an active room. Everything after it runs in `withTenant` for that org, so RLS applies and no `withSystem()` is needed.
  - Guest mutations use `guestAction()` (`src/server/guest-action.ts`): token → guest cookie or last-name verification → rate limit (`guest_access_attempt`) → Zod → idempotency key → `withTenant` with a synthetic guest context (`userId = guest:<reservation_id>`, no role, `can()` always false) → handler → `audit()` with `actor_type = guest` and the reservation as actor → outbox. The handler must audit, as in `action()`.
  - An order is billed when it is **delivered**, not when it is placed, inside the delivery transaction, through `folio.postRestaurantCharges` with `source = restaurant`. The `(source, source_ref)` unique index and the conditional status update make it exactly-once.
- **Consequences:**
  - One more public surface: it exposes only the menu and the room's own orders, refuses rooms without a checked-in stay, and is rate-limited and audited.
  - Cancelling before delivery never needs a reversal. A delivered order is corrected by reversing its postings (FR-10.5), not by editing the order.
  - Orders can be placed while the day is `auditing`; deliveries wait for the audit to finish.
  - Room QR tokens are bearer secrets of low value (they also need a checked-in stay and the guest's last name) and are stored readable so staff can reprint; rotation is the remedy for a leaked code.
- **Rejected:**
  - Clerk guest accounts or magic links (too much friction for a meal order).
  - Redis rate limiting (the app has no Redis; only the worker does).
  - `withSystem()` lookups for the token (widens the RLS bypass).
  - Posting at order time (cancellations would need reversals and the folio would show food not yet served).
  - Hashed tokens (staff could no longer reprint a room's code).

### ADR-027 Storage targets in the database, with the env bucket as fallback
- **Context:** Files went to one bucket from the `S3_*` env vars. Operators need to choose AWS S3 or Backblaze B2 (and change later) from the platform admin, without a redeploy and without losing files already stored.
- **Decision:**
  - `storage_target` (kernel schema): id slug, provider (`s3`, `backblaze`, `r2`, `other`), endpoint (null for AWS S3, which the SDK derives from the region), region, bucket **name**, access key id, the secret AES-GCM encrypted with the keyring (AAD `platform/storage/<id>`), path style, and `is_active` (partial unique index: at most one). Platform configuration, not tenant data: RLS on with no policy and no grants. The app and worker read it only through `stayflo_storage_targets()`, a `SECURITY DEFINER` function granted to `stayflo_app`; platform admin writes it via `withSystem()`.
  - A stored file reference is `<targetId>:<key>`. A bare key belongs to `env`, the `S3_*` bucket, so every file stored before this ADR keeps working and new files on `env` look as before. `isOwnKey` checks only the key part, exactly as before.
  - New files go to the active target, else `env`, else nowhere (uploads off). Reads and presigned downloads use the target named in the reference, active or not, so switching provider never strands a file.
  - `src/server/storage.ts` takes the targets from a source each runtime registers: `src/server/db.ts` (`withAnonymous` + `loadStorageTargets`) and the worker (its own pool). It keeps a snapshot refreshed in the background every 30 s, so a call inside an open transaction never waits on a second connection (PGlite's dev server multiplexes one session) except for the very first load; admin changes call `invalidateStorageTargets()`. Page queries check `storageConfigured()` before opening their transaction.
  - Every `S3Client` sets `requestChecksumCalculation` and `responseChecksumValidation` to `WHEN_REQUIRED`. Recent AWS SDK v3 releases send `x-amz-checksum-crc32` by default, which Backblaze B2 rejects; this also keeps presigned URLs free of checksum parameters.
- **Backblaze B2 notes:** endpoint `https://s3.<region>.backblazeb2.com`, region the middle part (for example `us-west-004`); access key = keyID, secret = applicationKey; buckets by name (the `bucketId` is only for B2's native API); buckets created before May 2020 lack the S3 API; uploads must be presigned PUT (no POST), which is what we use; browser uploads need bucket CORS (`PutBucketCors`).
- **Consequences:** a target can't be deleted while references use it (enforced by the admin service). A lost `ENCRYPTION_KEY` makes database targets unusable (their secret loads as null and using one throws), while `env` keeps working. A secret copied between targets fails its AAD check.
- **Later use (Unit 10.1):** website photos use two kinds, `website_upload` (the original, deleted once processed) and `website_image` (the stored WebP copies). `deleteObject` was added for them; it deletes by reference on the target the reference names.
- **Rejected:** a storage column on each of the four file tables (four migrations, and the append-only invoice row would need a new writable column); one active bucket with no memory of where files went (switching would strand old ID scans and invoices); keeping the settings env-only (no switching without a redeploy).

### ADR-028 Production database: provider-neutral managed Postgres
- **Context:** The design was written with Neon in mind, but no provider has been chosen and nothing in the code depends on one: the app and worker use node-postgres through Drizzle with a plain connection URL, and every migration is standard Postgres 16 SQL.
- **Decision:** Production runs on any managed Postgres that meets these requirements. Neon, Supabase, AWS RDS/Aurora and Crunchy Bridge are candidates.
  - **Postgres 16+** with the `btree_gist` extension available (ADR-005).
  - **A pooled endpoint in transaction mode** (PgBouncer or equivalent) for the app in `DATABASE_URL`. This is safe because the app only uses transaction-scoped `SET LOCAL` and `set_config(…, true)` (ADR-004).
  - **An unpooled, direct endpoint** for the worker and migrations in `DATABASE_URL_DIRECT`. The worker holds long transactions and the outbox relay's `FOR UPDATE SKIP LOCKED` (§8).
  - **The connection role owns the tables but is not a superuser.** It must be able to create the `NOLOGIN` role `stayflo_app` and `GRANT` it to itself (migration `0005_tenant-rls`). RLS is not `FORCE`d, so `withSystem()` works without `BYPASSRLS` (ADR-004).
  - **Point-in-time restore** with at least 7 days of history, RPO ≤ 5 min and RTO ≤ 4 h (PRD NFR "Backup / DR").
  - **SSL/TLS** connections, and a region close to Nepal for latency.
- **Consequences:** Choosing or switching provider is a configuration change (env vars plus a `db:migrate` run), not a code change. The provider is recorded here once chosen. Provider-specific features (Neon branching, Supabase auth or storage) are not used.
- **Rejected:** binding the design to one vendor before launch; self-hosted Postgres (backups, failover and patching would be ours to run).

### ADR-029 Markets as per-property country packs (Unit 8.1)
- **Context:** StayFlo launched Nepal-only: NPR, Nepal's taxes, the PAN and the Shrawan–Ashadh year were defaults all over the code. India (INR, GST) is next, and hotels elsewhere must work without a code change.
- **Decision:** Each property has a fixed `country` (ISO alpha-2). `marketOf(country)` (`src/utils/markets.ts`) maps it to `NP`, `IN` or `OTHER`, and `MARKETS` gives each one's defaults: currency, timezone, fiscal calendar, tax ID kind (`pan` \| `gstin` \| `tax_id`) and phone dial code. Market rules live in data, not branches:
  - **Accounting:** `ACCOUNTING_TEMPLATES[market]` seeds the accounts, taxes and charge codes. India's GST is CGST + SGST with the same compound order, and room nights are slabbed through `tax_rule` (5% below ₹7,500.01, 18% from it). `OTHER` seeds no taxes, because `tax_code.rate_bps` must be 1–10000; the accountant adds them.
  - **Tax IDs:** `taxIdError(kind, value)` is the one rule. Forms run it on the client through `withTaxIdCheck`, and services run it again through `checkTaxId(ctx.country, …)` (`src/server/taxId.ts`). `invoice.buyer_pan` (column name kept) accepts any 3–20 character ID.
  - **Invoices** snapshot `seller.taxIdKind`. Each tax total carries `output` (the last compound layer), so the taxable amount and the labels follow the market. BS dates print only for PAN sellers, and amounts in words only for NPR and INR.
  - **UI:** `TenantContext.country` drives property pages, and `MarketProvider`/`useTaxIdKind` give client components the tax ID's name. Group pages use the group's single country, if all its properties share one (`groupCountry`).
  - **Payments:** gateways are offered only for the currencies they declare (`gatewaysFor`).
- **Consequences:** A new market is a `MARKETS` entry, an accounting template and locale strings. The DB keeps a consistent Nepal default (`country 'NP'`, `NPR`, `Asia/Kathmandu`, `nepal`) for rows written outside the app, and the app always sends all four. Columns named `buyer_pan` and `payee_pan` keep their names; they hold whatever tax ID the market uses.
- **Rejected:** a country column per tenant (cross-border groups exist), and branching on `currency === 'NPR'` in each feature (scattered and untestable).

### ADR-030 One channel-manager aggregator behind a `ChannelProvider` seam
- **Status:** Accepted (Unit 9.1). **Partner: Channex.**
- **Context:** Hotels sell most room nights through OTAs. Integrating each OTA directly means separate certification, content rules and APIs per OTA, which is years of work and constant upkeep. A channel manager (an aggregator such as Channex, STAAH or SiteMinder) already holds those connections.
- **Decision:**
  - StayFlo integrates with **one** aggregator, through a `ChannelProvider` interface in `features/channels`: `listCatalog`, `pushAri`, `fetchBookings`, `parseWebhook`, `ackBooking`, plus declared `currencies` and `rateLimit`.
  - A deterministic **fake adapter**, allowed only in test mode, backs tests, e2e and demos.
  - Credentials live in `property_secret`. One connection per property and provider.
  - Sync follows §7.5: outbound through the outbox with values recomputed at push time; inbound stored once per revision, applied in order through the existing services, and held in a "needs attention" queue when the database refuses it.
  - The partner is chosen on: ARI and booking API completeness (including webhooks with revisions), coverage of the OTAs Nepal and India hotels use, sandbox access, price per property, and certification effort.
  - **Chosen: Channex.** It sells wholesale to PMS makers, its API v1 is public and REST/JSON:API, it has a self-serve staging environment, it offers a booking revisions feed (with acknowledgement) plus webhooks per property, and its price is published (a platform fee plus a per-property fee). STAAH was the alternative with the strongest India presence, but its API access starts with a partner request and its docs aren't public. SiteMinder needs a partnership agreement, an XML (OpenTravel) API and a certification run by its team. Before go-live Channex still certifies the integration and each hotel authorises its OTA accounts.
- **Consequences:** OTA coverage depends on the partner, and switching partner is a new adapter plus re-mapping, not a schema change. StayFlo inherits the partner's latency and outages; the outbox and nightly resync make those delays, not errors. A per-property partner fee becomes part of the plan pricing.
- **Rejected:**
  - Direct integrations per OTA (cost and certification per OTA).
  - Building on a single OTA's API first (leaves every other OTA manual).
  - Pushing ARI synchronously from Server Actions (couples a booking's latency and success to a partner, and breaks rule 8).
  - Letting OTA bookings bypass the inventory CHECK to "never lose a booking" (silent overbooking; the needs-attention queue makes the trade-off explicit instead).

### ADR-031 Hotel websites on subdomains: host rewrite, one resolver, a fail-open rate limit
- **Status:** Accepted (Unit 10.2).
- **Context:** Each published hotel site is served at `{address}.stayflo.com` to anonymous guests (FR-22.2). The site needs the tenant's published content and live prices, but anonymous requests have no tenant, rule 1 forbids deriving one from client input, and `withSystem()` is not for request paths. Property slugs are unique only per org, so they can't name a site globally. Public search is open to scraping and abuse.
- **Decision:**
  - The address is `website.slug`, unique across tenants, checked by format and a reserved-word list, required to publish, and changed only by the audited `website.set_address`.
  - `src/proxy.ts` routes by `Host` before Clerk: one label under `SITE_DOMAIN` is rewritten to `/{locale}/s/{slug}…`; the app's own hosts pass; every other host is a 404, and so is `/s/…` on an app host. The routing function is pure and unit-tested; it's off when `SITE_DOMAIN` is unset.
  - The tenant comes from the host's slug through one `SECURITY DEFINER` function, `stayflo_resolve_site`, which returns only the org and property of a published, active, non-deleted site. All reads after it run in `withTenant` for that property, the ADR-026 pattern. No RLS policy opens anything to the anonymous role.
  - Prices come from the staff search's own `availabilityIn`, filtered to plans with `bookable_online`, so the site can't drift from the front desk.
  - The search is rate-limited in Redis per hashed client address, and the limiter fails open: the search is a read that is fully priced by the database, so an outage of the limiter shouldn't take the hotel's site down. Security-sensitive limits (guest verification, ADR-026) stay in Postgres and fail closed.
- **Consequences:** a hotel's address is global and first-come; a change breaks shared links (the editor warns). Custom domains (Unit 10.4, ADR-033) add a second lookup in front of the same resolver. While Redis is down, searches are unlimited, bounded only by the database.
- **Rejected:**
  - Using the property slug as the address (not unique across tenants).
  - A public RLS policy on `website`, `property` and `rate_*` for the anonymous role (opens tenant tables broadly; one definer function is easier to audit).
  - Resolving the site in `withSystem()` (system transactions are for the relay, webhooks and platform admin).
  - A Postgres rate limit for search (a write per anonymous read) or a fail-closed limiter (a Redis outage would take every site's search down).

### ADR-032 Transactional email through an `EmailProvider` seam, Resend first
- **Status:** Accepted (Unit 10.3).
- **Context:** Website bookings need confirmation, modification and cancellation emails in the guest's language, and staff alerts (Unit 9.5) needed a channel. Email leaves our system, so a retried job must not send twice, and a hotel's guest must be able to reply to the hotel. Nepal has no dominant local email API; deliverability and a simple HTTP API matter more than price at MVP volume.
- **Decision:**
  - An `EmailProvider` contract (`features/notifications/providers/types.ts`): `send(message) → {id}`, errors sorted into `unauthorized`, `rejected` (give up) and `unavailable` (retry). Adapters only talk to the provider.
  - Resend is the first adapter: one HTTPS POST, an `Idempotency-Key` honoured for 24 hours, a verified sending domain (`EMAIL_FROM`), and the hotel's contact email as `reply_to`. `EMAIL_PROVIDER=log` (the default) only logs, for development, tests and installations without a provider.
  - Emails are queued only through the outbox (`notification.email`, `notification`) inside the business transaction. The worker sends once per key: `email_log` (UNIQUE `org, dedupe_key`) is checked before sending and written after, and the provider receives the same key, which covers a crash between its acceptance and our insert.
  - Copy lives in `en.json`/`ne.json` (`BookingEmail`, `StaffAlertEmail`); a pure renderer builds a single-column HTML part with inline styles and a text part, escaping every value.
- **Consequences:** a provider swap is one adapter. Bounces and complaints aren't tracked yet (a webhook can update `email_log` later). Staff alerts are English only. The worker needs `RESEND_API_KEY` and a verified domain before production sends anything.
- **Rejected:**
  - SMTP via nodemailer (no idempotency key, connection handling in the worker, poorer error classes).
  - Amazon SES (more setup, region choice and sandbox exit for a first launch; possible later behind the same seam).
  - Sending from the server action (an email can't be rolled back with the transaction).

### ADR-033 Hotels' own domains: our ownership proof first, the hosting provider behind a seam, one resolver
- **Status:** Accepted (Unit 10.4).
- **Context:** A hotel wants its site on its own domain with HTTPS (FR-22.4). The hosting provider (Vercel, where the app runs) serves a name and issues its certificate once the name is on the project and DNS points there. A name is global: if any tenant could claim any name first, one hotel could keep another's domain from going live, and adding names the tenant doesn't hold would fill our project with others' domains. Guests on a custom domain have no session, so the tenant must come from the host through the same kind of door as the subdomain (ADR-031).
- **Decision:**
  - The hotel proves it holds the name with our own TXT record (`_stayflo.<name>`, a random token per claim) before anything is asked of the provider. Pending claims may overlap across tenants; only one can be active (a partial unique index), and the first owner to prove control wins.
  - Checks run in the worker as a chain of delayed outbox jobs with a 72-hour window, a sequence number per chain and the row lock, so the actions never wait on DNS or the provider, a retry can't double-act, and "check now" simply starts a new chain.
  - The provider sits behind `HostingProvider` (add, state, remove), Vercel's domains API first and a stateless fake for development and tests. The records shown come from the provider once it answers, from published defaults before.
  - Requests on any other well-formed host are rewritten to the site pages with the hostname as the key; `stayflo_resolve_site_domain` (SECURITY DEFINER, only active domains of published sites) is the door, and everything after runs in `withTenant`. Other tenants' claims are seen only as two booleans through `stayflo_domain_claims`.
  - Once active, the domain is the site's canonical address: the subdomain answers 308 to it, and every link we generate uses it.
- **Consequences:** the proxy no longer 404s unknown hosts itself; each such request costs one resolver query before its 404. A domain whose DNS later moves away isn't noticed (no recheck of active domains yet). A hotel that buys a domain already active on another site needs support to move it. The worker needs a Vercel token with access to the project's domains.
- **Rejected:**
  - Relying on the provider's verification alone (Vercel only asks for a TXT record when another Vercel account uses the name, so it proves nothing to us).
  - A unique hostname across all claims (first-come squatting), and calling the provider from the action (latency and failures inside the user's transaction, and names added before ownership is shown).
  - Resolving the domain in the proxy with a database call (the proxy stays pure; the page already resolves the site).

### ADR-034 IRD CBMS: a sync row per document, retried by delayed outbox jobs, the IRD format in one adapter
- **Status:** Accepted (Unit 11.1).
- **Context:** IRD requires certified billing software to post each sales bill and sales return to CBMS in real time (ADR-014). CBMS is an external HTTP service that can be down, slow or refuse a document, and a hotel must be able to see what didn't arrive. IRD's own API document wasn't available while building; the only detailed description was community documentation.
- **Decision:**
  - A `cbms_sync` row is created with each Nepal document, in the issuing transaction, so "not in CBMS" is a query, not the absence of a log line. The post happens in the worker (`invoice.issued`, `credit_note.issued`), never in the action.
  - Retries are our own chain of delayed `cbms.sync` jobs with a sequence number and the row lock (as ADR-033's checks), recording each attempt, its code and error, so the state is visible and a staff "send again" cleanly replaces a chain. Refusals that need a person (login, fields, unknown bill) stop at once.
  - The property's CBMS login lives in `property_secret`, encrypted, write-only; saving it re-sends what waited for it.
  - Everything that depends on IRD's format (fields, dates, fiscal year, amounts, reply codes and their meaning) is in `cbms/payload.ts` and `cbms/client.ts`, pinned by unit tests, to be checked against IRD's document or test account before go-live.
  - The certification pack is four Nepal-only reports on the existing report and export machinery.
- **Consequences:** a document is posted after its transaction commits, usually within seconds (the relay's delay), not inside it. A post that IRD saved but whose transaction then failed is sent again (a bill answers `101`; a duplicate return is possible). Documents from before the unit are not sent. Mixed VAT and exempt charges on one invoice are reported as taxable.
- **Rejected:**
  - Posting from the issuing action (a CBMS outage would block invoicing, and the post can't be rolled back with the transaction).
  - BullMQ's own retries only (the attempts, codes and reasons would live in Redis, not where staff and reports can see them).
  - Waiting for IRD's document before building (the structure doesn't depend on it; the format is one adapter).

### ADR-035 City ledger: transfer postings into an append-only receivables sub-ledger, per property
- **Status:** Accepted (Unit 11.3).
- **Context:** Companies and OTAs settle stays on account, weeks later (FR-23.3). The folio ledger is append-only and per window; the journal is built from folio postings at night audit. The receivable must be visible per company, aged, partly paid and partly written off, without breaking either ledger.
- **Decision:**
  - A window's balance leaves the folio as one `transfer` posting (the kind reserved since Unit 3.1), invoiced to the company first, and becomes one `ar_item`. The folio is settled; the folio invariants (balance = Σ postings) hold.
  - Payments and write-offs live outside the folio (`ar_payment`, `ar_allocation`, `ar_write_off`), are append-only, and are journaled when recorded rather than at night audit, since they belong to no folio.
  - An item's open amount is derived (amount − allocations − write-offs), never stored, so it can't drift.
  - Accounts are per property, like folios and the chart of accounts.
- **Consequences:** a company's stays at two hotels of a group are two accounts. Corrections need reversal rows that don't exist yet. A credit note issued after a transfer doesn't reduce the item.
- **Rejected:**
  - Keeping company balances as open folios (no due dates, aging or partial allocation, and night audit would chase them as unsettled).
  - A stored `open_minor` on the item (an UPDATE on a ledger row, and a second truth).
  - Group-level accounts (the receivable and its journal are per property; group figures come from consolidation, ADR-036).

### ADR-036 Group consolidation: translate at report time, no revaluation entries
- **Status:** Accepted (Unit 11.4). Deviates from the plan, which asked for FX revaluation entries.
- **Context:** A group's properties keep their books in their own currencies (NPR, INR); the owner wants one set of numbers (FR-23.4). Each property's journal is in one currency; a foreign-currency payment is converted when it is taken (ADR-009), so no property holds open foreign-currency balances to revalue.
- **Decision:**
  - Consolidation is a read-only report computed when run, from the journals, `folio_posting`, `daily_stat` and an `fx_rate` table. Nothing converted is stored, and no journal entry is written.
  - The standard split: revenue and occupancy at the period's average rate; the trial balance with balance-sheet accounts at the closing rate and revenue and expense at each month's average rate. The difference is shown as a translation line that keeps it balanced.
  - Equity is translated at the closing rate too (no historical rates are kept), so the translation line carries what a full IAS 21 translation would split between equity and OCI.
  - Rates are entered by hand or fetched from Nepal Rastra Bank's public API (mid rate) in the worker; a manual rate always wins. A property without a rate is listed and left out rather than guessed.
  - Group reports and rates are the org admin's only.
- **Consequences:** changing a past rate changes past group reports (rates are reference data, editable). The trial balance shows the group's accounts summed by code, which assumes a shared chart of accounts across markets (the templates share codes 1000–5300; market-only codes such as 2120 CGST stay separate lines). No eliminations between properties.
- **Rejected:**
  - Revaluation journal entries per property (no foreign-currency balances exist to revalue; it would write to append-only ledgers for a report).
  - Storing consolidated snapshots (a second truth that goes stale when a rate is corrected).
  - One rate for everything (P&L at a closing rate overstates or understates a month's revenue when the rupee moves).
  - Guessing a missing rate from a neighbouring day outside the period, beyond the closing-rate fallback.


### ADR-037 Group blocks: held rooms count as sold, never the allowance; picked-up stays draw on the block
- **Status:** Accepted (Unit 12.1).
- **Context:** Sales holds rooms for a group months ahead and fills them with names over time (FR-24.1). Held rooms must be off sale everywhere (front desk, website, OTAs) without each path learning about blocks, and the block must never be oversold, under concurrency too.
- **Decision:**
  - A block's held rooms are part of `room_type_inventory.sold`; `group_block_night` keeps `held` and `picked`. Every availability reader, the ARI push and the inventory CHECK stay as they are.
  - Holding never uses the overbooking allowance: that risk belongs to the front desk's own bookings, not a contract with a group.
  - A reservation picked up from an open block moves `picked`, not `sold`; the CHECK `picked ≤ held` and the block row lock make the block's limit as strong as the hotel's.
  - After release, `held` follows the group's reservations (held = picked), and their changes move the hotel's inventory, so the same nights are never counted twice.
  - A group stay keeps the block's plan and is priced at the block's rate for its type; a modification can still override the rate (with `reservation.override_rate`), as for any stay.
  - Deposits are a schedule (due dates, amounts) against payments on the block's own house account, earliest due first; no ledger rows of their own, so the append-only ledger is untouched.
- **Consequences:** reports of rooms sold from inventory include held rooms (night audit counts posted nights, so occupancy stats are correct); a block's price change applies to later pick-ups only. Moving a group stay to a type the block doesn't hold needs taking it out of the group (not built).
- **Rejected:** a separate `blocked` column on inventory (every reader and the ARI push would need it); blocks as placeholder reservations (they would show on the tape chart, the arrivals list and in stats); deposits as folio charges (charging what isn't owed yet would distort the folio and tax).

### ADR-038 Partner portal: partners outside the organization, scoped by restrictive RLS on their account
- **Status:** Accepted (Unit 12.2).
- **Context:** Travel agencies and companies book their negotiated rates themselves (FR-24.2). They are not hotel staff: they must never see the PMS, another account's bookings or rates, or the hotel's guests, and an agent may work with several hotels in several organizations.
- **Decision:**
  - Partners are Clerk users who **never join the organization**. `partner_member` links an email address to a company account; the first sign-in with that address, verified by Clerk, claims it.
  - The tenant comes from Clerk `auth()` and the URL's membership id: `stayflo_partner_memberships(user_id)`, a SECURITY DEFINER function, returns the user's active memberships (active account, active property, live org). Nothing about the tenant comes from the request body.
  - Partner transactions set `app.partner_account_id`. Restrictive `partner_scope` policies on the tables a portal reads narrow the ordinary `tenant_isolation` to the account's own rows; folio and guest tables are reached only inside the booking service, never by a portal query.
  - A partner context has no role, so `can()` is never true for it; portal actions are `partnerAction()` with their own audit actor `partner`.
  - Agencies are billed gross. The commission (basis points of room revenue before tax) is stored on the city ledger item, shown as a credit, and written off to the `5300` Commissions account when the net is paid. Corporate accounts get negotiated rates and no commission.
  - Portal bookings confirm at once when rooms are free, the account is active and within its credit limit; the hotel is notified.
- **Consequences:** a negotiated plan can't be sold on the website (CHECK). The chart of accounts must keep an active expense account with code `5300` for agency payments (the template's; refused with a message otherwise). One email can hold memberships at several hotels; the portal lists them.
- **Rejected:** Clerk org memberships with a partner role (a partner would join the hotel's org and every staff query would need a role filter, and Clerk counts them as seats); a separate auth system (a second login to maintain); deducting commission from the invoice (the hotel's VAT invoice must show the full price).

### ADR-039 Dynamic pricing: rules adjust a kept base price, summed and clamped, with an explicit lock
- **Status:** Accepted (Unit 12.3).
- **Context:** Revenue managers want prices to follow demand (FR-24.3) without losing the prices they set, and every channel must sell the adjusted price. Rules run repeatedly (hourly and after every change), so they must never compound.
- **Decision:**
  - `rate_price.amount_minor` stays the selling price; the staff price is kept in `base_amount_minor` while rules adjust the night, with the applied `rule_bps`. Evaluation always starts from the base, so it is idempotent.
  - Matching rules **add up**, then the plan's floor and ceiling clamp the sum. Floor and ceiling are **percentages of the base** (how far rules may move a price), not absolute prices.
  - A **lock per night** keeps the staff price; rules skip it. Ordinary edits change only the base.
  - Occupancy is per room type, sold over sellable (physical − out of order), group blocks counted as sold.
  - Inline repricing after every change, an hourly sweep for demand, optimistic writes so a staff edit is never overwritten, one `rate_price.auto` audit entry per plan per run, and `ari.changed` so channels follow.
- **Consequences:** reports, the grid and channels see one price per night. A rule only acts on base plans; derived plans follow. Changes from bookings show within the hour, not instantly.
- **Rejected:** overwriting the grid's price (runs would compound and the staff price would be lost); first or strongest rule wins (harder to predict than a sum); absolute floor and ceiling prices (they differ per room type and season, so one plan-level value would be wrong); pricing at booking time only (channels would sell a different price than the hotel's).

### ADR-040 Gateways abroad on the hotel's own accounts; StayFlo billed through its own Stripe by market
- **Status:** Accepted (Unit 12.4).
- **Context:** Properties outside Nepal need online payments in their currency (FR-24.4), and StayFlo must bill groups outside Nepal, where manual NPR invoicing doesn't work. StayFlo must not hold hotels' money.
- **Decision:**
  - Guest payments go to **the hotel's own Stripe or Razorpay account**, with credentials per property in `property_secret`, like Khalti and Fonepay. Stripe uses hosted Checkout and Razorpay hosted Payment Links, so no provider script runs in our pages and card data never reaches us.
  - **Webhooks are a nudge, not proof.** A webhook is verified under the property's own secret, then the intent is settled by looking the session or link up with the hotel's key (ADR-012), so a forged or replayed event can't post money and repeats post once.
  - Stripe and Razorpay post to the **`wallet_clearing`** account role (money held by a gateway until paid out), like Khalti and Fonepay; no new account.
  - **StayFlo billing by market:** a group whose first active property is in India pays in INR, any other non-Nepal group in USD, through **StayFlo's own Stripe account**; Nepali groups stay manual (ADR-016). Prices per currency live in `plan_price`. Owners subscribe through Checkout and manage card and cancellation in Stripe's portal.
  - **Exception to rule 1:** the billing webhook (`/api/webhooks/stripe-billing`) writes `subscription` in `withSystem()`: no user is signed in, and the group comes from the metadata StayFlo put on the subscription, read back from Stripe with StayFlo's key, never from the request. ESLint allows it in that one file.
  - Stripe's subscription is the source of truth for Stripe-billed groups: the webhook copies it whole and audits changes as the system. A superadmin's change in `/admin` is overwritten by the next Stripe event for that group.
- **Consequences:** each hotel signs up with Stripe or Razorpay itself and adds the webhook URL we show. The INR and USD prices are placeholders until StayFlo sets them. Plan changes for a Stripe-billed group go through support (the portal can't switch between ad hoc prices); cancelling and resubscribing works self-serve.
- **Rejected:** a StayFlo platform account with Stripe Connect (StayFlo would be the merchant of record, with KYC and payout duties in every country); Razorpay Standard Checkout (its script would run in our pages); a currency picked by the owner (prices and tax would follow the choice, not where the group operates); Stripe Products and Prices kept in sync with `plan` (two catalogues to keep equal; `price_data` per checkout uses ours).

### ADR-041 One night audit report per closed day, for owners; daily revenue retired
- **Status:** Accepted (after Unit 12.4).
- **Context:** Night audit exported four separate files (daily revenue, occupancy, payments, tax). They suit the accountant and the night auditor, but none answers an owner's question at the end of the day: who is in which room, booked by whom, on what plan and rate, for how much longer, and what they owe. The In house report had only room, guest and dates, and wasn't exported by the audit. Daily revenue overlapped the occupancy figures.
- **Decision:**
  - The audit makes **one workbook** per closed day: the day's figures, the rooms in house with booked-by, plan, that night's rate, days to check-out and balance, and revenue by charge code on the first sheet; payments and tax on their own sheets.
  - The **In house report** carries the same columns on the reports page, and is its default.
  - **Daily revenue is retired** as a report. Its one-day form is the workbook's revenue section; the `revenue` enum value stays so old exports remain listed and downloadable.
  - The rate is the night's own price in `reservation_night` (what the audit posted), not the rate plan's list price; the balance counts postings up to the closed date, so the file reads the same whenever it is made.
- **Consequences:** FR-14.5 lists the night audit report instead of daily revenue. One file per night instead of four in the exports list. A file can be made again for any closed date from the night audit page.
- **Rejected:** keeping four files and adding a fifth (still nothing to forward as one); a PDF (owners and accountants want to filter and sum); putting the room list on its own sheet (the owner asked for one report, read top to bottom).

### ADR-042 Events: one screen for every type, the database guards confirmed halls, bills post once at close
- **Status:** Accepted and built: booking (Unit 14.2), charges, closing and cancellation (Unit 14.3), the kitchen side, paperwork, guest list, group link and report (Unit 14.4), 2026-12-30. In 14.3 the once-only guard became a unique `source_ref` per item rather than `posting_id` columns, and the event terms an `event_setting` row (see the Built note in the implementation plan).
- **Context:** Hotels in Nepal earn a large share of revenue from NGO trainings, meetings, weddings and parties in their halls, run by the front desk. They need to hold a hall without losing it to a later booking, quote per person or per item, bill on the real headcount without being undercut, cook event meals alongside room service, and bill on credit.
- **Decision:**
  - One `event` model and one screen for every type; the type only opens optional sections by default.
  - A venue is one whole space; a divisible hall is two venues (no partitions).
  - Confirmed and completed events block their venue through a gist exclusion on sessions, filtered by a `blocks_venue` flag the service sets; enquiries and tentative holds only warn. This mirrors `room_assignment` (ADR-005).
  - People are billed at the higher of guaranteed and actual, per day for packages and per meal for catering.
  - Charges accumulate as editable rows and post only at close, once, through the posting service onto the event's own house-account folio; advances, invoices, refunds and the city ledger work on that folio unchanged.
  - Catering is the menu module with a category kind, not a second menu; event meals are a separate table, not `kitchen_order` (which needs a room and a reservation, and posts on delivery).
  - Front desk discounts are capped by a property limit; above it needs `event.discount`.
- **Consequences:** the ledger stays append-only and the folio, invoice and city-ledger code needs no changes beyond a new posting source; a completed event can't be changed (corrections are reversals on its folio, as for any folio). The kitchen screen reads two sources. Venue turnaround buffers between events are not modelled.
- **Rejected:** a separate module per event type (the same data, three times); posting each day's charges at night audit (headcounts are often settled only at the end, and a training billed in pieces is harder to invoice); catering as KOTs (they post per delivery to a guest's folio); halls as room types (they would enter inventory, ARI and occupancy); blocking tentative holds (the hotel chose to warn).

### ADR-043 Money out: an append-only payables sub-ledger, expenses journaled when recorded, stock at moving average cost
- **Status:** Accepted 2027-01-01 (Units 15.1–15.6 built).
- **Context:** StayFlo recorded only money coming in. Hotels asked for what they spend and owe, their stores and their kitchen's food cost, and for the night audit to show both sides. They still keep a separate accounting package (PRD §7).
- **Decision:**
  - Payables mirror the city ledger (ADR-035): vendors, bills, payments, allocations, credit notes and cancellations are append-only rows per property, and each is journaled through `postJournalEntry` on the business date when it is recorded, not batched at night audit. Corrections are new rows (a credit note, a cancellation, a reversal), never edits.
  - Input VAT is an asset account (1200) and Accounts payable a liability (2200), found by code, so the tax owed can be netted by the accountant; TDS is a liability per TDS type (`tds_type`, accounting feature), with rates kept as data, not code. *(As built in 15.1: not system keys, because a migration can't use an enum value it adds in the same transaction, and the backfill runs with it.)*
  - Quick expenses are journaled at once up to a property approval limit; above it they wait, unjournaled, for approval. *(As built in 15.2: an expense recorded by someone who may approve is journaled at once whatever its amount; approval and rejection are rows of their own, so the expense row is never updated.)*
  - One cash drawer per property, counted once a business date; the expected amount is computed from every feature's cash movements, read through their `index.ts`. *(As built in 15.3: the drawer lives in `payables`; "since the last count" is by the time a row was written, not its business date; the first count is an opening count with nothing expected.)*
  - Stock lives in a new `stores` feature (the name `inventory` is room stock). Quantities are bigint thousandths and values bigint minor units (no floats, rule 5); each item and store keeps a balance changed only by the movement service under a row lock, with CHECKs against negative stock. Valuation is moving average cost; the last unit out takes the rounding. Receipts Dr Inventory; issues, waste and count differences move value to expense accounts. *(As built in 15.4: stock without a bill comes in as opening stock against Owner's equity; a cancelled bill's stock goes back out at today's average cost, the difference from what it cost journaled to the item's account; a count is recorded in one go rather than drafted.)*
  - Recipes cost dishes and compare expected with actual use; a sale never moves stock, because kitchens rarely follow exact quantities and the balance would drift.
  - Pooled event equipment is guarded by a trigger that locks the item and sums overlapping confirmed sessions, because a gist exclusion can't compare sums.
- **Consequences:** the trial balance gains real expense and payable balances; the night audit report and daily statistics show money out; a new storekeeper role. Payroll, fixed assets and depreciation, purchase orders and bank reconciliation stay outside StayFlo.
- **Rejected:** journaling expenses at night audit (the cash count would lag the day's spending); FIFO valuation (more rows and no benefit for a hotel store); deducting stock on each sale; a full general ledger replacement.

### ADR-044 Day use: reservations with a time slot, rooms guarded by time as well as by night
- **Status:** Accepted 2027-01-01 (planned: Units 16.1–16.3, after P15).
- **Context:** Many guests use a room for part of a day, booked by phone or as walk-ins. Stays are date ranges `[arrival, departure)`; a same-day stay is an empty range, which overlaps nothing, so it would bypass the `room_assignment` exclusion (ADR-005) and the night inventory without an error.
- **Decision:**
  - A day-use stay is a reservation (`kind day_use`) with a slot and no night rows, so guests, folios, payments, invoices and registration cards work unchanged.
  - Every assignment gets a `held` time range (check-in time on arrival to check-out time on departure, in the property's time zone, extended by a late check-out) with a second gist exclusion on `(room_id, held)`.
  - A day-use room is assigned when it is booked. A slot past the check-in time holds one unit of that night's inventory for its type until check-out.
  - The charge posts at check-in, not at night audit; the audit refuses to run while a day-use guest is in the house.
  - Day-use rooms are reported on their own lines and left out of occupancy and ADR.
- **Consequences:** every query that treats "in house" as `arrival ≤ date < departure` must be checked and listed in Unit 16.1; late check-outs gain a real conflict check.
- **Rejected:** letting arrival equal departure without a time guard (silent double bookings); a separate day-booking entity (duplicates guests, folios and invoices); converting every stay to time ranges only (rewrites the whole reservation core).

