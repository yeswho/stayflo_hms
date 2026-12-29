import type { Consolidation } from './service/consolidate';
import type { OrgContext } from '@/server/tenant';
import { and, desc, eq, gte } from 'drizzle-orm';
import { withTenant } from '@/server/db';
import { addDays } from '@/utils/BusinessDate';
import { formatScaled, parseRate } from './rates';
import { fxRate } from './schema';
import { consolidate } from './service/consolidate';
import { groupCurrencies, groupProperties, groupSettingsOf } from './service/rates';
import 'server-only';

export type { Consolidation } from './service/consolidate';

/** The default period: the month of the latest open business date among the group's properties, up to it. */
async function defaultPeriod(ctx: OrgContext) {
  return withTenant(ctx, async (tx) => {
    const properties = await groupProperties(tx, ctx.orgId);
    const to = properties.map(p => p.businessDate).sort().at(-1) ?? new Date().toISOString().slice(0, 10);
    return { from: `${to.slice(0, 7)}-01`, to };
  });
}

/** Consolidated revenue, occupancy and trial balance for a period (the current month without one). */
export async function getConsolidation(ctx: OrgContext, period: { from?: string; to?: string }): Promise<Consolidation> {
  const fallback = period.from && period.to ? null : await defaultPeriod(ctx);
  const from = period.from ?? fallback!.from;
  const to = period.to ?? fallback!.to;
  return withTenant(ctx, tx => consolidate(tx, ctx.orgId, from <= to ? from : to, to));
}

export type FxRateView = { id: string; rateDate: string; baseCurrency: string; quoteCurrency: string; rate: string; source: 'manual' | 'nrb' };

export type FxSetup = {
  reportingCurrency: string;
  nrbFeed: boolean;
  /** Every currency the group converts between. */
  currencies: string[];
  /** The last 90 days of rates, newest first. */
  rates: FxRateView[];
  today: string;
};

/** The group's reporting currency, feed switch, currencies and recent rates, for the exchange-rates page. */
export async function getFxSetup(ctx: OrgContext, today: string): Promise<FxSetup> {
  return withTenant(ctx, async (tx) => {
    const settings = await groupSettingsOf(tx, ctx.orgId);
    const rows = await tx
      .select({ id: fxRate.id, rateDate: fxRate.rateDate, baseCurrency: fxRate.baseCurrency, quoteCurrency: fxRate.quoteCurrency, rate: fxRate.rate, source: fxRate.source })
      .from(fxRate)
      .where(and(eq(fxRate.orgId, ctx.orgId), gte(fxRate.rateDate, addDays(today, -90))))
      .orderBy(desc(fxRate.rateDate), fxRate.baseCurrency, fxRate.quoteCurrency)
      .limit(500);
    return {
      reportingCurrency: settings.reportingCurrency,
      nrbFeed: settings.nrbFeed,
      currencies: await groupCurrencies(tx, ctx.orgId),
      rates: rows.map(r => ({ ...r, rate: formatScaled(parseRate(r.rate)) })),
      today,
    };
  });
}
