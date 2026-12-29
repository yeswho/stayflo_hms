import type { DeleteFxRateData, FetchNrbRatesData, SaveFxRateData, SaveGroupSettingsData } from '../model';
import type { NrbFeed } from '../nrb';
import type { RateRow } from '../rates';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext } from '@/server/tenant';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { NRB_MAX_DAYS } from '../model';
import { formatScaled, nrbMid, parseRate } from '../rates';
import { fxRate, groupSetting } from '../schema';
import 'server-only';

// The group's reporting currency and exchange rates (Unit 11.4, FR-23.4, ADR-036). Reference data at group
// level: changed in place. NRB's rates arrive by the worker (`fx.nrb_fetch`) and never replace a manual one.

type Audit = (entry: AuditEntry) => Promise<void>;

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason] } });

/** Who the NRB feed's rows are by. */
const NRB_USER = 'system:nrb';

/** The group's active properties, oldest first: id, name, slug, currency and open business date. */
export function groupProperties(tx: DbExecutor, orgId: string) {
  return tx
    .select({ id: property.id, name: property.name, slug: property.slug, currency: property.currency, businessDate: property.currentBusinessDate })
    .from(property)
    .where(and(eq(property.orgId, orgId), eq(property.isActive, true)))
    .orderBy(asc(property.createdAt), asc(property.name));
}

/** The group's settings, or the default before the first save: its first property's currency, no feed. */
export async function groupSettingsOf(tx: DbExecutor, orgId: string) {
  const [row] = await tx.select().from(groupSetting).where(eq(groupSetting.orgId, orgId));
  if (row) {
    return { reportingCurrency: row.reportingCurrency, nrbFeed: row.nrbFeed, saved: true };
  }
  const [first] = await groupProperties(tx, orgId);
  return { reportingCurrency: first?.currency ?? 'NPR', nrbFeed: false, saved: false };
}

/** The currencies the group converts between: its properties' and its reporting currency. */
export async function groupCurrencies(tx: DbExecutor, orgId: string) {
  const settings = await groupSettingsOf(tx, orgId);
  const properties = await groupProperties(tx, orgId);
  return [...new Set([settings.reportingCurrency, ...properties.map(p => p.currency)])].sort();
}

/**
 * Saves the reporting currency and the NRB switch. Turning the feed on fetches the last 31 days at once
 * (`fx.nrb_fetch`), so a new group has rates for this month's report.
 */
export async function saveGroupSettings(ctx: OrgContext, tx: DbExecutor, input: SaveGroupSettingsData, audit: Audit, today: string) {
  const before = await groupSettingsOf(tx, ctx.orgId);
  await tx.insert(groupSetting)
    .values({ orgId: ctx.orgId, reportingCurrency: input.reportingCurrency, nrbFeed: input.nrbFeed, updatedBy: ctx.userId })
    .onConflictDoUpdate({ target: groupSetting.orgId, set: { reportingCurrency: input.reportingCurrency, nrbFeed: input.nrbFeed, updatedBy: ctx.userId } });
  const backfill = input.nrbFeed && !(before.saved && before.nrbFeed);
  if (backfill) {
    await emit(tx, 'fx.nrb_fetch', { from: addDays(today, -(NRB_MAX_DAYS - 1)), to: today }, { orgId: ctx.orgId, dedupeKey: `nrb:backfill:${today}` });
  }
  await audit({ action: 'group.settings.save', entityType: 'group_setting', entityId: ctx.orgId, before: before.saved ? { reportingCurrency: before.reportingCurrency, nrbFeed: before.nrbFeed } : null, after: input });
  return { ...input, backfill };
}

/**
 * Saves a manual rate for a day and pair, replacing that day's rate (an NRB one too). Refused while the
 * same day has the pair the other way round: one direction per day, so reports never read two answers.
 */
export async function saveFxRate(ctx: OrgContext, tx: DbExecutor, input: SaveFxRateData, audit: Audit) {
  const scaled = parseRate(input.rate);
  const [reverse] = await tx
    .select({ id: fxRate.id })
    .from(fxRate)
    .where(and(eq(fxRate.orgId, ctx.orgId), eq(fxRate.rateDate, input.rateDate), eq(fxRate.baseCurrency, input.quoteCurrency), eq(fxRate.quoteCurrency, input.baseCurrency)));
  if (reverse) {
    throw field('baseCurrency', 'reverse_exists', 'This day already has a rate for the pair the other way round.', 'CONFLICT');
  }
  const [before] = await tx
    .select({ rate: fxRate.rate, source: fxRate.source })
    .from(fxRate)
    .where(and(eq(fxRate.orgId, ctx.orgId), eq(fxRate.rateDate, input.rateDate), eq(fxRate.baseCurrency, input.baseCurrency), eq(fxRate.quoteCurrency, input.quoteCurrency)));
  const rate = formatScaled(scaled);
  const [row] = await tx.insert(fxRate)
    .values({ orgId: ctx.orgId, rateDate: input.rateDate, baseCurrency: input.baseCurrency, quoteCurrency: input.quoteCurrency, rate, source: 'manual', createdBy: ctx.userId })
    .onConflictDoUpdate({ target: [fxRate.orgId, fxRate.rateDate, fxRate.baseCurrency, fxRate.quoteCurrency], set: { rate, source: 'manual', createdBy: ctx.userId } })
    .returning({ id: fxRate.id });
  await audit({
    action: 'fx.rate.save',
    entityType: 'fx_rate',
    entityId: row!.id,
    before: before ? { rate: formatScaled(parseRate(before.rate)), source: before.source } : null,
    after: { ...input, rate },
  });
  return { id: row!.id, rate };
}

/** Removes a rate (a wrong entry, or an NRB one the group doesn't want). */
export async function deleteFxRate(ctx: OrgContext, tx: DbExecutor, input: DeleteFxRateData, audit: Audit) {
  const [row] = await tx.delete(fxRate).where(and(eq(fxRate.orgId, ctx.orgId), eq(fxRate.id, input.id))).returning();
  if (!row) {
    throw field('id', 'not_found', 'There is no such exchange rate.', 'NOT_FOUND');
  }
  await audit({ action: 'fx.rate.delete', entityType: 'fx_rate', entityId: row.id, before: { rateDate: row.rateDate, baseCurrency: row.baseCurrency, quoteCurrency: row.quoteCurrency, rate: formatScaled(parseRate(row.rate)), source: row.source } });
  return { id: row.id };
}

/** Queues NRB's rates for `from`–`to` now (at most 31 days); the worker fetches and stores them. */
export async function requestNrbRates(ctx: OrgContext, tx: DbExecutor, input: FetchNrbRatesData, audit: Audit) {
  if (daysBetween(input.from, input.to) >= NRB_MAX_DAYS) {
    throw field('from', 'too_long', `At most ${NRB_MAX_DAYS} days at a time.`);
  }
  await emit(tx, 'fx.nrb_fetch', input, { orgId: ctx.orgId, dedupeKey: `nrb:${input.from}:${input.to}:${ctx.requestId}` });
  await audit({ action: 'fx.nrb.fetch', entityType: 'group_setting', entityId: ctx.orgId, after: input });
  return { queued: true };
}

/**
 * Stores NRB's rates for the currencies the group uses (`X → NPR`, the mid per one unit), for `fx.nrb_fetch`.
 * An NRB row of the same day is refreshed; a manual one is kept. Nothing to store for an NPR-only group.
 */
export async function storeNrbRates(tx: DbExecutor, orgId: string, range: FetchNrbRatesData, feed: NrbFeed) {
  const wanted = new Set((await groupCurrencies(tx, orgId)).filter(code => code !== 'NPR'));
  if (wanted.size === 0) {
    return { stored: 0, skipped: 'nothing_to_fetch' as const };
  }
  const quotes = (await feed.rates(range.from, range.to)).filter(q => wanted.has(q.currency) && q.date >= range.from && q.date <= range.to);
  // A day with the pair entered the other way round (`NPR → INR`) keeps that one: one direction per day
  const reversed = new Set((await tx
    .select({ rateDate: fxRate.rateDate, currency: fxRate.quoteCurrency })
    .from(fxRate)
    .where(and(eq(fxRate.orgId, orgId), eq(fxRate.baseCurrency, 'NPR'), inArray(fxRate.quoteCurrency, [...wanted]))))
    .map(r => `${r.rateDate}:${r.currency}`));
  let stored = 0;
  for (const quote of quotes) {
    if (reversed.has(`${quote.date}:${quote.currency}`)) {
      continue;
    }
    const rate = formatScaled(nrbMid(quote.buy, quote.sell, quote.unit));
    const written = await tx.insert(fxRate)
      .values({ orgId, rateDate: quote.date, baseCurrency: quote.currency, quoteCurrency: 'NPR', rate, source: 'nrb', createdBy: NRB_USER })
      .onConflictDoUpdate({
        target: [fxRate.orgId, fxRate.rateDate, fxRate.baseCurrency, fxRate.quoteCurrency],
        set: { rate },
        setWhere: sql`${fxRate.source} = 'nrb'`,
      })
      .returning({ id: fxRate.id });
    stored += written.length;
  }
  return { stored, quotes: quotes.length, currencies: [...wanted] };
}

/** Every rate of the group up to `to`, for building closing and average tables. */
export async function rateRowsUpTo(tx: DbExecutor, orgId: string, to: string): Promise<RateRow[]> {
  const rows = await tx
    .select({ rateDate: fxRate.rateDate, base: fxRate.baseCurrency, quote: fxRate.quoteCurrency, rate: fxRate.rate })
    .from(fxRate)
    .where(and(eq(fxRate.orgId, orgId), lte(fxRate.rateDate, to)));
  return rows.map(r => ({ rateDate: r.rateDate, base: r.base, quote: r.quote, scaled: parseRate(r.rate) }));
}

/** Groups with the NRB feed on, for the nightly fan-out (a platform job: the system reads every group). */
export async function nrbGroups(tx: DbExecutor) {
  const rows = await tx.select({ orgId: groupSetting.orgId }).from(groupSetting).where(eq(groupSetting.nrbFeed, true));
  return rows.map(r => r.orgId);
}
