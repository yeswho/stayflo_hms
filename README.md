# StayFlo HMS

A multi-tenant, cloud **Hotel Management System** (SaaS) for hotel groups and independent hotels. Nepal is the launch market: English and Nepali, Bikram Sambat dates, the Nepal fiscal year, VAT-ready invoices, and Khalti and Fonepay payments.

One subscription (a **tenant**) is a hotel group, which is one Clerk organization. A group owns one or more **properties** (hotels).

> **Status:** MVP (Phase 1) in progress. Units P0–P6, 7.1 and 7.2 are built. Still to do: the rest of 7.3 (impersonation, plan changes, Sentry for dead jobs), 7.4 (white-label branding) and 7.5 (marketing site). See [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

## What it does

| Area | Features |
|---|---|
| Setup | Hotel groups and properties, setup wizard, staff with a role per property |
| Rooms & rates | Room types and rooms, per-night inventory (730 nights ahead), rate plans with derived rates, rate grid, restrictions, overbooking allowance, availability search |
| Reservations | Guest profiles shared across the group (ID data protected), bookings, modify, cancel, no-show, tape chart with drag-and-drop room assignment |
| Front desk | Check-in, walk-in, check-out, registration card, front-desk dashboard |
| Housekeeping | Room status board, tasks, mobile attendant view, maintenance tickets |
| Finance | Folios with split windows and routing, append-only postings, payments (cash, card terminal, bank, Khalti, Fonepay QR), refunds, VAT and service charge, double-entry journal, gap-free invoices and credit notes with PDF |
| Night audit | Pre-checks, resumable six-step audit (manual or scheduled), daily statistics, reports and exports |
| Restaurant | Menu, room QR codes, guest self-ordering, kitchen display (KOT), waiter delivery billed to the folio |
| Data migration | CSV/XLSX import of rooms, guests, reservations and menu items: column mapping, dry run, chunked commit, batch rollback |
| SaaS platform | Plans and limits, trial, billing page, `/admin` for StayFlo staff (overview, queues, tenants, users, audit log, storage) |

## Tech stack

- **Next.js 16** (App Router, React Server Components, Server Actions), **React 19**, **TypeScript**
- **Tailwind CSS 4** + **shadcn/ui**
- **Clerk** for sign-in, organizations and roles
- **PostgreSQL 16** with **Drizzle ORM**: Row-Level Security, `btree_gist` exclusion constraints, append-only ledger triggers
- **BullMQ** on **Redis 7** in a separate worker process, fed by a transactional **outbox**
- **next-intl** for English (`en`) and Nepali (`ne`)
- **Vitest** (unit, integration on PGlite, concurrency on real Postgres, browser UI), **Playwright** (end-to-end), Storybook
- Sentry, LogTape + Better Stack, Checkly

Built on the open-source [ixartz SaaS Boilerplate](https://github.com/ixartz/SaaS-Boilerplate). Its demo parts were removed (ADR-024).

## Architecture in brief

```
Browser ──▶ Next.js app (Vercel) ──pooled──▶ PostgreSQL 16  ◀──direct── Worker (container)
             proxy.ts: Clerk + locale          RLS per tenant          outbox relay ──▶ Redis (BullMQ)
             Server Actions via action()       outbox, job_run         job handlers ◀──┘
             /api/webhooks/{clerk,khalti,fonepay}
External: Clerk · Khalti / Fonepay · S3-compatible storage · Sentry / Better Stack
```

- **Every write** is a Server Action built by `action()` (`src/server/action.ts`): sign-in → tenant → permission → Zod → service → `withTenant` transaction → audit log → outbox → `ActionResult`.
- **Tenant isolation** has two layers: application filters by `org_id`, and Postgres RLS under the restricted role `stayflo_app`.
- **The database guarantees correctness:** no double-booked room (gist `EXCLUDE`), no overselling (inventory `CHECK`), no edited ledger rows (triggers and grants), balanced journals (deferred trigger), gap-free invoice numbers (row-locked sequence).
- **Async work** is written to the `outbox` table in the business transaction. The worker relays it to BullMQ and runs each job once (`job_run`). App code never calls `queue.add`.
- **Money** is `bigint` minor units. **Dates** are stored in AD; BS is display only. Hotel logic uses the property's business date, never the wall clock.

## Documentation

| Document | What's in it |
|---|---|
| [docs/PRD.md](docs/PRD.md) | Requirements (`FR-x.y`), personas, role and permission matrix, MVP vs Phase 2–3 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Topology, request lifecycle, folder boundaries, schema, critical flows, async processing, ADRs |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | Ordered build units (P0–P7) with done criteria |
| [docs/TDD.docx](docs/TDD.docx) | Technical design document (plain-language summary of the design) |
| [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md) | Product context and the visual design system |
| [CLAUDE.md](CLAUDE.md) | Working rules for AI-assisted development in this repo |

## Getting started

### Requirements

- Node.js **24+** and npm
- Docker (for local Postgres 16 and Redis 7)
- A Clerk application with **Organizations** enabled

### 1. Install

```shell
git clone <this repo> stayflo_hms
cd stayflo_hms
npm install
```

### 2. Configure environment

`.env` (committed) has safe local defaults, including the local database URL. Put secrets in **`.env.local`** (not committed):

```shell
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...   # or override the one in .env
CLERK_SECRET_KEY=sk_test_...
CLERK_WEBHOOK_SIGNING_SECRET=whsec_...          # for the Clerk mirror webhook
ENCRYPTION_KEY=...                              # base64 of 32 random bytes: openssl rand -base64 32
REDIS_URL=redis://127.0.0.1:6379                # only if not the default
```

- `ENCRYPTION_KEY` encrypts payment gateway credentials and signs guest QR sessions. Keep it stable. Changing it makes saved secrets unreadable and logs guests out.
- Point Clerk's webhook at `<your URL>/api/webhooks/clerk` (organization and membership events). Locally, use a tunnel, or run **Sync from Clerk** on the Staff page.
- File storage (imports, PDFs, ID scans) uses the `S3_*` variables in `.env`, or a storage target set up in `/admin/settings/storage`.
- All variables are validated in `src/libs/Env.ts` (app) and `src/libs/WorkerEnv.ts` (worker).

### 3. Run

```shell
npm run dev          # starts Docker Postgres (stayflo_dev on :5433), applies migrations, runs Next.js + Spotlight
```

In a second terminal, for background jobs (night audit, imports, PDFs, payments):

```shell
docker compose up -d redis
npm run worker:dev
```

Open http://localhost:3000, sign up, create an organization, and follow the setup wizard. Sample import files for a property are in `sample-imports/`.

### Connecting a database client

Use host `127.0.0.1`, port `5433`, user and password `postgres`, database `stayflo_dev`, SSL off. The `postgres` user bypasses RLS, so you see every tenant's rows. Never UPDATE or DELETE ledger tables by hand.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Local app with Docker Postgres (started and migrated) and Sentry Spotlight |
| `npm run worker:dev` | Background worker (needs Redis) |
| `npm run build-local` | Production build against an in-memory PGlite |
| `npm run lint` / `lint:fix` | ESLint (`@antfu/eslint-config`; no Prettier) |
| `npm run check:types` | `tsc --noEmit` |
| `npm run check:deps` | knip: unused files, exports and dependencies |
| `npm run check:i18n` | Locale keys vs `en.json` |
| `npm run gen:actions` | Regenerate the `/admin` action catalog after adding or changing a server action |
| `npm run test` | All Vitest projects |
| `npm run test:e2e` | Playwright (own PGlite and server on :3008) |
| `npm run db:generate` | Create a migration from schema changes |
| `npx drizzle-kit generate --custom --name=<name>` | Empty SQL migration for RLS, EXCLUDE, triggers, grants |
| `npm run db:migrate` | Apply migrations |
| `npm run db:studio` | Drizzle Studio |
| `npm run storybook` | Component explorer |

### Tests

| Files | Type | Runs on |
|---|---|---|
| `*.test.ts` | Unit | Node |
| `*.test.tsx`, `src/hooks/**/*.test.ts` | UI | Vitest browser mode |
| `*.int.test.ts` | Integration | In-process PGlite (`createTestDb()` in `tests/support/db.ts`) |
| `*.pg.test.ts` | Concurrency | Real Postgres; skipped unless `TEST_PG_URL` is set |
| `tests/**/*.e2e.ts` | End-to-end | Playwright |

Real-Postgres tests locally:

```shell
docker compose up -d postgres
TEST_PG_URL=postgresql://postgres:postgres@127.0.0.1:5433/stayflo_test npx vitest run --project pg
```

Signed-in end-to-end tests need a Clerk test user and organization (`E2E_CLERK_USER_EMAIL`, `E2E_CLERK_USER_ID`, `E2E_CLERK_ORG_ID`); without them they skip.

## Project structure

```text
src/
├── app/[locale]/
│   ├── (marketing)/            # public landing page
│   ├── (guest)/r/[token]/      # guest room-QR menu and ordering (no sign-in)
│   └── (auth)/
│       ├── dashboard/          # group pages: properties, staff, guests, imports, billing, setup
│       │   └── [propertySlug]/ # hotel workspace: front desk, tape chart, HK, folios, audit, kitchen…
│       ├── onboarding/
│       └── admin/              # StayFlo platform admin
├── app/api/webhooks/           # clerk, khalti, fonepay
├── features/<domain>/          # one folder per domain: schema, model, service/, repo, actions, queries, jobs, components
├── server/                     # kernel: action(), tenant, rbac, db (withTenant/withSystem), outbox, audit, errors
├── workers/                    # worker entry point, outbox relay, job runner, topic → handler registry
├── models/Schema.ts            # re-exports every feature schema (drizzle-kit entry)
├── libs/  utils/  components/  locales/{en,ne}.json
migrations/                     # Drizzle SQL migrations (never edit an applied one)
tests/                          # e2e, integration and test support
docs/                           # PRD, architecture, implementation plan, TDD
```

Features import each other only through `@/features/<x>` (its `index.ts`). Only `src/server/db.ts` touches the raw database connection.

## Development rules (short version)

The full rules are in [CLAUDE.md](CLAUDE.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

1. Every database access goes through `withTenant()` (or the `tx` it gives). The tenant comes only from Clerk `auth()` and the URL slug.
2. Every tenant table has `org_id` (+ `property_id`), composite foreign keys, RLS with the `tenant_isolation` policy, explicit grants to `stayflo_app`, and a place in the isolation tests.
3. Every mutation is an `action()` with a name, a permission, a Zod input and an `audit()` call. Then run `npm run gen:actions` and add its description in English and Nepali.
4. The ledger is append-only. Correct with reversals and credit notes.
5. Money is `bigint` minor units (`src/utils/money.ts`); percentages are basis points. No floats.
6. Store dates in AD; show BS. Use the property's business date, never `new Date()`, for hotel logic.
7. Background work goes through `emit(tx, topic, payload)`. Handlers must be idempotent.
8. Every user-visible string is in both `src/locales/en.json` and `ne.json`.
9. Before each commit: `npm run check:types && npm run lint && npm run test` (Lefthook also runs knip). Commits follow Conventional Commits.

## Deployment

| Part | Target |
|---|---|
| Web app | Vercel. `npm run build` applies migrations, then builds |
| Worker | Container from `Dockerfile.worker` (Railway or Fly), with `/healthz` on `WORKER_PORT` (default 8081) |
| Database | A managed Postgres 16 that meets [ADR-028](docs/ARCHITECTURE.md#adr-028-production-database-provider-neutral-managed-postgres) (`btree_gist`, pooled + direct URLs, non-superuser owner, point-in-time restore). Provider not chosen yet |
| Queue | Managed Redis (`noeviction`) |
| Files | S3-compatible storage (AWS S3, Backblaze B2 or Cloudflare R2), configured in `/admin` |

Set `DATABASE_URL` (pooled) for the app and `DATABASE_URL_DIRECT` (unpooled) for the worker in the hosts' environment settings, never in the repo. Platform roles are set in Clerk's dashboard: user public metadata `{"platformRole": "superadmin"}` or `"support"`.

## License

MIT. See [LICENSE](LICENSE). The project is derived from the ixartz SaaS Boilerplate, whose copyright notice is kept in the license file.
