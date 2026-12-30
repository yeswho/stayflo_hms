# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**StayFlo HMS** is a multi-tenant Hotel Management System SaaS. Nepal is the launch market. It is built on the ixartz SaaS Boilerplate: Next.js 16 App Router, React 19, TypeScript, Tailwind 4 + shadcn/ui, Clerk, Drizzle ORM/PostgreSQL, next-intl, Vitest and Playwright. Requires Node 24+ and npm.

Source-of-truth docs. Read the relevant sections before working on a unit:
- `docs/ARCHITECTURE.md`: topology, request lifecycle, folder boundaries, schema, critical flows, ADRs
- `docs/PRD.md`: requirements (`FR-x.y`), role and permission matrix, MVP vs Phase 2–3
- `docs/IMPLEMENTATION_PLAN.md`: ordered vertical units (P0–P7) with done-criteria

## Workflow rules

- Work **one implementation unit at a time**, only when explicitly told ("execute Unit X.Y"). Stop after each unit, report, and wait for review.
- Build each unit vertically: schema/migration → service → repo → actions → UI → tests.
- If a unit needs to deviate from ARCHITECTURE.md, say so and update the relevant section or ADR in the same unit.
- **Mandatory verification gate after every unit.** All must pass:
  ```shell
  npm run check:types && npm run lint && npm run test
  ```
  Also run `npm run check:deps` (knip; Lefthook runs it on commit) and `npm run check:i18n` when locale files change. Fix the cause; change tests only if they are wrong. Report the failing output if a gate cannot be made to pass.
- A unit that touches UI is not done until the design workflow below has run, including `/impeccable audit` and `/impeccable polish`.

## Commands

```shell
npm run dev            # Next.js + Docker Postgres (stayflo_dev on :5433, started and migrated) + Sentry Spotlight
npm run build-local    # Production build against in-memory PGlite
npm run lint / lint:fix
npm run check:types    # tsc --noEmit (there is no `check-types` script)
npm run check:deps     # knip — unused files/exports/deps fail
npm run check:i18n     # locale keys vs en.json
npm run gen:actions    # regenerate the /admin action catalog after adding or changing a server action (+ AdminActionDocs en/ne)
npm run test                              # all Vitest projects
npx vitest run path/to/file.test.ts       # single file
npx vitest run --project unit -t "name"   # project + test-name filter
npm run test:e2e                          # Playwright (own PGlite + server on :3008)
npm run db:generate                       # migration from schema changes
npx drizzle-kit generate --custom --name=<name>   # SQL migration for RLS/EXCLUDE/triggers/roles
npm run db:migrate / db:studio
```

Test file types:
- `*.test.ts`: node unit tests.
- `*.test.tsx` and `src/hooks/**/*.test.ts`: browser-mode UI tests.
- `*.int.test.ts`: in-process PGlite integration tests (project `integration`). Use `createTestDb()` / `resetDb()` from `tests/support/db.ts`. Test helpers import as `@tests/support/…`; `server-only` is stubbed in Vitest.
- `*.pg.test.ts`: real-Postgres concurrency tests (project `pg`), skipped unless `TEST_PG_URL` is set. Locally: `docker compose up -d postgres`, then `TEST_PG_URL=postgresql://postgres:postgres@127.0.0.1:5433/stayflo_test npx vitest run --project pg`.
- `tests/**/*.e2e.ts`: Playwright.

`docker-compose.yml` provides Postgres 16 (host port 5433) and Redis 7 (6379); override with `POSTGRES_PORT`/`REDIS_PORT`. PGlite (build-local, e2e, integration tests) always loads `btree_gist`. The worker (`npm run worker:dev`, needs Redis; `worker:build` bundles to `dist/worker`) runs with `--conditions=react-server`, because `server-only` throws in plain Node; keep that flag in any new worker script.

## Architecture essentials

- **Tenancy:** a Clerk organization (`orgId`) is a hotel group. A `property` row is one hotel. Property-scoped pages live under `/[locale]/dashboard/[propertySlug]/…`. Group-level pages (properties, staff, guests, imports, billing) are under `/dashboard/…`. Platform super-admin is under `/[locale]/admin`.
- **Request path:** `src/proxy.ts` (next-intl + Clerk on protected routes; org-less users go to `/onboarding/organization-selection`) → Server Action built with `action()` (`src/server/action.ts`): auth → `requireTenant()` → `can(permission)` → Zod → domain service → `withTenant(tx)` → audit + outbox → `ActionResult`.
- **Features:** `src/features/<domain>/{index.ts, schema.ts, model.ts, service/, repo.ts, actions.ts, queries.ts, jobs.ts, components/}`. `src/models/Schema.ts` only re-exports the feature schemas (it is the drizzle-kit entry). The server kernel lives in `src/server/`.
- **Async:** a separate BullMQ worker (`src/workers/index.ts`) shares the schema and services. Jobs are enqueued **only** through the transactional `outbox` table.
- **Local DB:** dev uses the compose Postgres, database `stayflo_dev` (`DATABASE_URL` in `.env`; `scripts/dev-db.sh` creates and migrates it, with a 30s idle-in-transaction timeout). `build-local` and e2e pin their own PGlite on `127.0.0.1:5432`. Migrations run through `db:migrate`, never at app runtime. PGlite runs one transaction at a time, so never await a second connection inside a transaction (it hangs every connection there); `currentTransaction()` (`src/server/openTransaction.ts`) gives the open one.

## Non-negotiable rules

1. **Tenant scoping.** Every DB access goes through `withTenant(ctx, …)`, or a `tx` it provides. Never import `@/libs/DB` outside `src/server/db.ts`. `withSystem()` is only for the outbox relay, the Clerk webhook mirror and platform admin. Derive the tenant only from Clerk `auth()` and the URL slug, never from client input.
2. **Every tenant table** has `org_id` (+ `property_id` if property-scoped), composite FKs `(org_id, x_id)`, and in a custom migration: `ENABLE ROW LEVEL SECURITY` (not FORCE, ADR-004), the `tenant_isolation` policy and explicit grants to `stayflo_app`. Add it to the isolation tests (pattern: `src/server/rls.int.test.ts`).
3. **Every mutation** is an `action()` (`src/server/action.ts`) with a `name`, a permission from `src/server/rbac.ts` (matrix = PRD §3), and a Zod input. The handler must call the `audit()` it receives at least once, or the transaction rolls back. UI permission checks (`<Can>`) are cosmetic only. A new or changed action needs `npm run gen:actions` and a one-line description in `AdminActionDocs` (en and ne); `actionCatalog.test.ts` enforces both.
4. **The ledger is append-only.** Never UPDATE or DELETE `folio_posting`, `payment`, `journal_entry`, `journal_line`, `invoice` (except print fields) or `audit_log`. Corrections are reversals or credit notes. Postings use `property.current_business_date`, never `new Date()`.
5. **Money:** `bigint` minor units + currency. Percentages are basis points. Use `src/utils/money.ts`. Never use floats or `parseFloat` for money.
6. **Dates:** store AD (`date` for hotel dates, `timestamptz` for instants, `daterange '[arrival, departure)'` for stays). BS (Bikram Sambat) is display only (`src/utils/nepali-date.ts`, `<DualDate>`). The table covers BS 2000–2090, and 2084+ are projections. Respect the property timezone (Asia/Kathmandu is +05:45).
7. **Inventory and double booking** are guaranteed by the DB: `room_type_inventory` CHECK + conditional update, and the `room_assignment` gist `EXCLUDE`. Change them only through the reservation/assignment services.
8. **Async work:** call `emit(tx, topic, payload)` (`src/server/outbox.ts`; topics and payload schemas in `src/server/topics.ts`, handlers in `src/workers/registry.ts`) inside the business transaction. Never call `queue.add` from app code. Job handlers must be idempotent (`job_run`).
9. **Feature boundaries:** import other features only via `@/features/<x>` (their `index.ts`). Services, repos and queries carry `import 'server-only'`. The worker never imports UI or `next/*`.
10. **Env vars** go through `src/libs/Env.ts` (both the schema and `runtimeEnv`); worker-only vars go through `src/libs/WorkerEnv.ts`, because `Env.ts` requires the app's Clerk keys. Secrets go in `.env.local`. Per-property gateway credentials are stored encrypted (`property_secret`).
11. **i18n:** every user-visible string goes in both `src/locales/en.json` and `ne.json`. Use `Link`/`useRouter` from `@/libs/I18nNavigation`. Clerk falls back to `enUS` for `ne`.
12. **Schema changes:** edit `features/*/schema.ts`, then run `npm run db:generate`. Put constraints Drizzle can't express (RLS, EXCLUDE, triggers, grants, extensions) in custom migrations. Never edit applied migrations.

## Frontend & UI design workflow

Design skills live in `.claude/skills/` (versions pinned in `skills-lock.json`). Product context lives in `PRODUCT.md`, and the visual system in `DESIGN.md`. impeccable v4 replaced the old `.impeccable.md` with these two files.

- **Before** creating or editing any component, page, layout or stylesheet:
  - Load `impeccable`. Its setup runs `.claude/skills/impeccable/scripts/impeccable context`, which reads `PRODUCT.md`/`DESIGN.md`. Read its `reference/craft-floor.md` before the edit.
  - Load `emil-design-eng` and `apple-design` too.
  - On **public-facing pages only** (hotel website templates, the StayFlo marketing site), also load `design-taste-frontend` (taste-skill). It is for marketing sites: never use it on staff screens.
- **Visual restraint (house rules; they win over any skill):**
  - About 90% neutral monochrome. On screen the light theme is warm linen (`#E7E3DC` background, `#F2EFE9` surfaces, `#1C1A17` ink and primary) so it doesn't glare; print and `.paper` printables stay `#FAFAFA`/`#FFFFFF`/`#18181B`. Colour carries meaning only (room status, balance due, errors). Define colours only as tokens in `src/styles/global.css`.
  - Use `tabular-nums` monospace for room numbers, prices, dates, and folio and invoice numbers.
  - Use 1px hairline borders, not heavy shadows or nested cards. No decorative or generic AI gradients.
  - Nepali (`ne`) text needs a font that covers Devanagari, and room for its taller line height.
- **Two surfaces:**
  - **Staff PMS/POS** (`dashboard/**`, `admin/**`, `src/features/*/components`) is impeccable's *Operate* mode: dense, keyboard-first tables and side-sheet drawers, with visible focus and shortcuts. Motion is minimal and functional.
  - **Public hotel websites** (Phase 2) are *Persuade* mode: editorial hospitality layouts.
- **After** building or changing a page or major component:
  - Run `/impeccable audit <target>`, then `/impeccable polish <target>`, and fix what they find.
  - Then run the unit gate.
- Skills never override this file. Keep shadcn primitives, i18n in `en`/`ne`, `<Can>`, and the React Compiler rule (no `useMemo`/`useCallback`). Never edit vendored skill files to silence a check.

## Conventions

- UI: reuse shadcn primitives in `src/components/ui`; theme colors only via `src/styles/global.css`. The React Compiler is on, so don't add `useMemo`/`useCallback`.
- Imports use the `@/` alias. ESLint (`@antfu/eslint-config`) formats code; there is no Prettier step.
- Commits follow Conventional Commits (commitlint hook). Pre-commit runs `eslint --fix`, `check:types` and knip.
- `skills/saas-builder` is for bootstrapping new copies of the upstream boilerplate. Its demo-specific rules (DemoBadge, `ownerId` scoping) do **not** apply here (ADR-024).
