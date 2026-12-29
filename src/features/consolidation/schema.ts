// Group consolidation tables (ARCHITECTURE §7.9, ADR-036, Unit 11.4). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
//
// Both are group-level (org only, no property): the currency the group reports in, and the exchange rates
// that turn each property's own currency into it. Rates are reference data, not ledger: an accountant may
// correct or remove one, and the NRB feed refreshes its own rows but never a manual one.
import { sql } from 'drizzle-orm';
import { boolean, char, check, date, foreignKey, index, numeric, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { organization } from '../tenancy/schema';

/** `nrb`: Nepal Rastra Bank's published rate, the mid of its buy and sell, per one unit. */
export const fxRateSourceEnum = pgEnum('fx_rate_source', ['manual', 'nrb']);

/** One row per group, made on first save. Without one, the group reports in its first property's currency. */
export const groupSetting = pgTable(
  'group_setting',
  {
    orgId: text('org_id').primaryKey(),
    reportingCurrency: char('reporting_currency', { length: 3 }).notNull(),
    /** Fetch Nepal Rastra Bank's daily rates for the currencies the group needs. */
    nrbFeed: boolean('nrb_feed').default(false).notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId], foreignColumns: [organization.id] }),
    check('group_setting_currency_format', sql`${t.reportingCurrency} ~ '^[A-Z]{3}$'`),
  ],
);

/**
 * How many `quote` one `base` was worth on `rate_date` (`INR → NPR 1.60075`). One rate per group, day and
 * pair; the other direction and crosses are derived when reports read them.
 */
export const fxRate = pgTable(
  'fx_rate',
  {
    orgId: text('org_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    rateDate: date('rate_date').notNull(),
    baseCurrency: char('base_currency', { length: 3 }).notNull(),
    quoteCurrency: char('quote_currency', { length: 3 }).notNull(),
    rate: numeric('rate', { precision: 18, scale: 8 }).notNull(),
    source: fxRateSourceEnum('source').default('manual').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId], foreignColumns: [organization.id] }),
    uniqueIndex('fx_rate_day_pair_unique').on(t.orgId, t.rateDate, t.baseCurrency, t.quoteCurrency),
    index('fx_rate_pair_idx').on(t.orgId, t.baseCurrency, t.quoteCurrency, t.rateDate),
    check('fx_rate_currency_format', sql`${t.baseCurrency} ~ '^[A-Z]{3}$' and ${t.quoteCurrency} ~ '^[A-Z]{3}$'`),
    check('fx_rate_pair', sql`${t.baseCurrency} <> ${t.quoteCurrency}`),
    check('fx_rate_positive', sql`${t.rate} > 0`),
  ],
);
