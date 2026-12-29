import type { Rate, RateRow } from '../rates';
import type { DbExecutor } from '@/server/db';
import { and, between, eq, inArray, lte, sql } from 'drizzle-orm';
import { account, dailyStat, folioPosting, journalEntry, journalLine } from '@/models/Schema';
import { addDays } from '@/utils/BusinessDate';
import { divRoundHalfUp } from '@/utils/money';
import { averageTable, convertMinor, rateText, resolveRate, tableOn } from '../rates';
import { groupProperties, groupSettingsOf, rateRowsUpTo } from './rates';
import 'server-only';

// Group consolidation (Unit 11.4, FR-23.4, ADR-036): every active property's figures in the group's
// reporting currency. Revenue and occupancy are converted at the period's average rate. The trial balance
// takes assets, liabilities and equity at the closing rate on its date and each month's revenue and expense
// at that month's average rate; what that leaves unbalanced is the translation difference, shown as its own
// equity line. A property whose currency has no rate to the reporting currency is listed and left out.

type GroupProperty = { id: string; name: string; currency: string };

/** A converted figure keeps the rate it used, as six decimals, so a reader can check it. */
type ConsolidatedRevenueRow = { propertyId: string; name: string; currency: string; netMinor: string; taxMinor: string; totalMinor: string; rate: string; groupNetMinor: string; groupTaxMinor: string; groupTotalMinor: string };
type ConsolidatedOccupancyRow = { propertyId: string; name: string; roomsAvailable: number; roomsSold: number; occupancyBps: number; currency: string; roomRevenueMinor: string; rate: string; groupRoomRevenueMinor: string };
type ConsolidatedAccountRow = { code: string; name: string; type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'; debitMinor: string; creditMinor: string };

export type Consolidation = {
  reportingCurrency: string;
  from: string;
  to: string;
  /** Properties left out: no rate from their currency to the reporting currency up to `to`. */
  missing: Array<{ propertyId: string; name: string; currency: string }>;
  revenue: { rows: ConsolidatedRevenueRow[]; netMinor: string; taxMinor: string; totalMinor: string };
  occupancy: { rows: ConsolidatedOccupancyRow[]; roomsAvailable: number; roomsSold: number; occupancyBps: number; roomRevenueMinor: string; adrMinor: string; revparMinor: string };
  trialBalance: { rows: ConsolidatedAccountRow[]; translationMinor: string; debitMinor: string; creditMinor: string };
};

const BALANCE_SHEET = new Set(['asset', 'liability', 'equity']);

/** The last day of the month `date` is in: `2026-02-10` → `2026-02-28`. */
function monthEnd(date: string): string {
  const next = addDays(`${date.slice(0, 7)}-28`, 4).slice(0, 7);
  return addDays(`${next}-01`, -1);
}

async function revenueOf(tx: DbExecutor, orgId: string, properties: GroupProperty[], rates: Map<string, Rate>, reporting: string, from: string, to: string) {
  const sums = properties.length === 0
    ? []
    : await tx
        .select({
          propertyId: folioPosting.propertyId,
          net: sql<string>`coalesce(sum(${folioPosting.amountMinor}) filter (where ${folioPosting.kind} = 'charge'), 0)::text`,
          tax: sql<string>`coalesce(sum(${folioPosting.amountMinor}) filter (where ${folioPosting.kind} = 'tax'), 0)::text`,
        })
        .from(folioPosting)
        .where(and(
          eq(folioPosting.orgId, orgId),
          inArray(folioPosting.propertyId, properties.map(p => p.id)),
          between(folioPosting.businessDate, from, to),
          inArray(folioPosting.kind, ['charge', 'tax']),
        ))
        .groupBy(folioPosting.propertyId);
  const byProperty = new Map(sums.map(s => [s.propertyId, s]));
  const total = { net: 0n, tax: 0n };
  const rows = properties.map((p) => {
    const rate = rates.get(p.id)!;
    const net = BigInt(byProperty.get(p.id)?.net ?? '0');
    const tax = BigInt(byProperty.get(p.id)?.tax ?? '0');
    const groupNet = convertMinor(net, p.currency, reporting, rate);
    // Tax converts on its own and the total is their sum, so the columns add up in the reporting currency
    const groupTax = convertMinor(tax, p.currency, reporting, rate);
    total.net += groupNet;
    total.tax += groupTax;
    return {
      propertyId: p.id,
      name: p.name,
      currency: p.currency,
      netMinor: net.toString(),
      taxMinor: tax.toString(),
      totalMinor: (net + tax).toString(),
      rate: rateText(rate),
      groupNetMinor: groupNet.toString(),
      groupTaxMinor: groupTax.toString(),
      groupTotalMinor: (groupNet + groupTax).toString(),
    };
  });
  return { rows, netMinor: total.net.toString(), taxMinor: total.tax.toString(), totalMinor: (total.net + total.tax).toString() };
}

async function occupancyOf(tx: DbExecutor, orgId: string, properties: GroupProperty[], rates: Map<string, Rate>, reporting: string, from: string, to: string) {
  const sums = properties.length === 0
    ? []
    : await tx
        .select({
          propertyId: dailyStat.propertyId,
          available: sql<string>`coalesce(sum(${dailyStat.roomsAvailable}), 0)::text`,
          sold: sql<string>`coalesce(sum(${dailyStat.roomsSold}), 0)::text`,
          revenue: sql<string>`coalesce(sum(${dailyStat.roomRevenueMinor}), 0)::text`,
        })
        .from(dailyStat)
        .where(and(eq(dailyStat.orgId, orgId), inArray(dailyStat.propertyId, properties.map(p => p.id)), between(dailyStat.businessDate, from, to)))
        .groupBy(dailyStat.propertyId);
  const byProperty = new Map(sums.map(s => [s.propertyId, s]));
  const bps = (sold: number, available: number) => (available === 0 ? 0 : Number(divRoundHalfUp(BigInt(sold) * 10_000n, BigInt(available))));
  const total = { available: 0, sold: 0, revenue: 0n };
  const rows = properties.map((p) => {
    const rate = rates.get(p.id)!;
    const s = byProperty.get(p.id);
    const available = Number(s?.available ?? 0);
    const sold = Number(s?.sold ?? 0);
    const revenue = BigInt(s?.revenue ?? '0');
    const groupRevenue = convertMinor(revenue, p.currency, reporting, rate);
    total.available += available;
    total.sold += sold;
    total.revenue += groupRevenue;
    return { propertyId: p.id, name: p.name, roomsAvailable: available, roomsSold: sold, occupancyBps: bps(sold, available), currency: p.currency, roomRevenueMinor: revenue.toString(), rate: rateText(rate), groupRoomRevenueMinor: groupRevenue.toString() };
  });
  const per = (n: number) => (n === 0 ? '0' : divRoundHalfUp(total.revenue, BigInt(n)).toString());
  return { rows, roomsAvailable: total.available, roomsSold: total.sold, occupancyBps: bps(total.sold, total.available), roomRevenueMinor: total.revenue.toString(), adrMinor: per(total.sold), revparMinor: per(total.available) };
}

async function trialBalanceOf(tx: DbExecutor, orgId: string, properties: GroupProperty[], rateRows: RateRow[], reporting: string, asOf: string) {
  if (properties.length === 0) {
    return { rows: [], translationMinor: '0', debitMinor: '0', creditMinor: '0' };
  }
  const month = sql<string>`to_char(${journalEntry.businessDate}, 'YYYY-MM')`;
  const lines = await tx
    .select({
      propertyId: journalLine.propertyId,
      code: account.code,
      name: account.name,
      type: account.type,
      month,
      net: sql<string>`sum(${journalLine.debitMinor} - ${journalLine.creditMinor})::text`,
    })
    .from(journalLine)
    .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
    .innerJoin(account, eq(account.id, journalLine.accountId))
    .where(and(eq(journalLine.orgId, orgId), inArray(journalLine.propertyId, properties.map(p => p.id)), lte(journalEntry.businessDate, asOf)))
    .groupBy(journalLine.propertyId, account.code, account.name, account.type, month);
  const currencyOf = new Map(properties.map(p => [p.id, p.currency]));
  const closing = tableOn(rateRows, asOf);
  const monthly = new Map<string, Map<string, bigint>>();
  const averageFor = (ym: string) => {
    let table = monthly.get(ym);
    if (!table) {
      const end = monthEnd(`${ym}-01`);
      table = averageTable(rateRows, `${ym}-01`, end > asOf ? asOf : end);
      monthly.set(ym, table);
    }
    return table;
  };
  // One balance per account across properties, keyed by code and name (the template gives every property the same chart)
  const accounts = new Map<string, { code: string; name: string; type: ConsolidatedAccountRow['type']; net: bigint }>();
  for (const line of lines) {
    const currency = currencyOf.get(line.propertyId)!;
    const table = BALANCE_SHEET.has(line.type) ? closing : averageFor(line.month);
    // A month before any average falls back to the closing rate
    const rate = resolveRate(table, currency, reporting) ?? resolveRate(closing, currency, reporting)!;
    const key = `${line.code}\u0000${line.name}`;
    const entry = accounts.get(key) ?? { code: line.code, name: line.name, type: line.type, net: 0n };
    entry.net += convertMinor(BigInt(line.net), currency, reporting, rate);
    accounts.set(key, entry);
  }
  let debit = 0n;
  let credit = 0n;
  const rows = [...accounts.values()]
    .filter(a => a.net !== 0n)
    .sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name))
    .map((a) => {
      debit += a.net > 0n ? a.net : 0n;
      credit += a.net < 0n ? -a.net : 0n;
      return { code: a.code, name: a.name, type: a.type, debitMinor: (a.net > 0n ? a.net : 0n).toString(), creditMinor: (a.net < 0n ? -a.net : 0n).toString() };
    });
  // Signed like a balance (+ debit): the line that makes the converted debits and credits equal
  const translation = credit - debit;
  return {
    rows,
    translationMinor: translation.toString(),
    debitMinor: (debit + (translation > 0n ? translation : 0n)).toString(),
    creditMinor: (credit + (translation < 0n ? -translation : 0n)).toString(),
  };
}

/** The group's consolidated revenue and occupancy for `from`–`to` and trial balance as of `to`. */
export async function consolidate(tx: DbExecutor, orgId: string, from: string, to: string): Promise<Consolidation> {
  const { reportingCurrency } = await groupSettingsOf(tx, orgId);
  const all = await groupProperties(tx, orgId);
  const rateRows = await rateRowsUpTo(tx, orgId, to);
  const average = averageTable(rateRows, from, to);
  const closing = tableOn(rateRows, to);
  const rates = new Map<string, Rate>();
  const missing: Consolidation['missing'] = [];
  for (const p of all) {
    // Average for the period's flows; a property with no rate at all can't be converted
    const rate = resolveRate(average, p.currency, reportingCurrency);
    if (rate && resolveRate(closing, p.currency, reportingCurrency)) {
      rates.set(p.id, rate);
    } else {
      missing.push({ propertyId: p.id, name: p.name, currency: p.currency });
    }
  }
  const included = all.filter(p => rates.has(p.id));
  return {
    reportingCurrency,
    from,
    to,
    missing,
    revenue: await revenueOf(tx, orgId, included, rates, reportingCurrency, from, to),
    occupancy: await occupancyOf(tx, orgId, included, rates, reportingCurrency, from, to),
    trialBalance: await trialBalanceOf(tx, orgId, included, rateRows, reportingCurrency, to),
  };
}
