// SaaS plans and subscriptions (FR-16.1–16.3, ADR-016, ARCHITECTURE §6.3). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { bigint, char, check, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { organization } from '../tenancy/schema';

/**
 * Billing state only. Suspension is `organization.status` (ARCHITECTURE §8.4), which every write checks;
 * a subscription never blocks anything on its own, a superadmin decides.
 */
export const subscriptionStatusEnum = pgEnum('subscription_status', ['trialing', 'active', 'past_due', 'cancelled']);

/** `manual`: invoiced and paid off-platform (bank, Fonepay). `stripe`: StayFlo's Stripe account, outside Nepal (Unit 12.4, ADR-040). */
export const billingProviderEnum = pgEnum('billing_provider', ['manual', 'stripe']);

/** What a plan unlocks beyond its limits. Empty in the MVP: every plan has every module. */
export type PlanFeatures = Record<string, boolean>;

/** Platform catalogue, seeded by migration. Every tenant may read it (the billing page compares plans). */
export const plan = pgTable(
  'plan',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    /** Null: no limit. */
    maxProperties: integer('max_properties'),
    /** Active rooms across the whole group. Null: no limit. */
    maxRooms: integer('max_rooms'),
    features: jsonb('features').$type<PlanFeatures>().default({}).notNull(),
    /** Monthly price in minor units of `currency`. */
    priceMinor: bigint('price_minor', { mode: 'bigint' }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    sort: smallint('sort').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  table => [
    check('plan_limits_positive', sql`coalesce(${table.maxProperties}, 1) > 0 and coalesce(${table.maxRooms}, 1) > 0`),
    check('plan_price_nonnegative', sql`${table.priceMinor} >= 0`),
  ],
);

/**
 * One per hotel group. A trigger on `organization` inserts the trial (migration 0081), whichever path creates
 * the row: the Clerk webhook, the admin re-sync or property creation's placeholder. `stayflo_app` may only
 * read its own; changes are the platform's (Unit 7.3).
 */
export const subscription = pgTable('subscription', {
  orgId: text('org_id').primaryKey().references(() => organization.id),
  planCode: text('plan_code').notNull().references(() => plan.code),
  status: subscriptionStatusEnum('status').notNull(),
  /** The end of the trial while trialing, otherwise the end of the paid period. */
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
  provider: billingProviderEnum('provider').default('manual').notNull(),
  /** The Stripe subscription (`sub_…`) while `provider = 'stripe'`. */
  providerRef: text('provider_ref'),
  /** The Stripe customer (`cus_…`), kept after a Stripe subscription ends so a new one reuses it (Unit 12.4). */
  providerCustomer: text('provider_customer'),
  /** What the group is billed in on Stripe (INR or USD, Unit 12.4); null while billed manually in NPR. */
  currency: char('currency', { length: 3 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
}, t => [
  uniqueIndex('subscription_provider_ref_unique').on(t.providerRef),
  index('subscription_provider_customer_idx').on(t.providerCustomer),
  check('subscription_stripe', sql`${t.provider} <> 'stripe' or (${t.providerRef} is not null and ${t.currency} is not null)`),
]);

/**
 * A plan's monthly price in another currency (Unit 12.4): groups outside Nepal subscribe through Stripe in
 * INR (India) or USD (elsewhere). `plan.price_minor` stays the NPR price. Platform catalogue like `plan`.
 */
export const planPrice = pgTable(
  'plan_price',
  {
    planCode: text('plan_code').notNull().references(() => plan.code),
    currency: char('currency', { length: 3 }).notNull(),
    priceMinor: bigint('price_minor', { mode: 'bigint' }).notNull(),
  },
  t => [
    primaryKey({ columns: [t.planCode, t.currency] }),
    check('plan_price_positive', sql`${t.priceMinor} > 0`),
    check('plan_price_currency', sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);
