import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, isNull, lte, max, ne, sql } from 'drizzle-orm';
import { folioPosting } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { account, chargeCode, journalEntry, journalLine, taxCode, taxRule } from './schema';
import 'server-only';

// Accounting settings reads (Unit 4.1). Money goes to the page as decimal-free minor units in strings:
// bigint doesn't cross the server/client boundary as JSON, and the page formats it.

export type AccountView = { id: string; code: string; name: string; type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'; systemKey: string | null; isActive: boolean };
export type ChargeCodeView = {
  id: string;
  code: string;
  name: string;
  category: 'room' | 'fnb' | 'misc' | 'service_charge' | 'tax' | 'payment';
  revenueAccountId: string;
  systemKey: string | null;
  isActive: boolean;
  /** By tax code: each with its slab, minor units as strings. */
  taxes: { code: string; slabMinMinor: string | null; slabMaxMinor: string | null }[];
};
export type TaxVersionView = { id: string; kind: 'percent' | 'fixed_per_night' | 'fixed_per_person'; rateBps: number | null; amountMinor: string | null; inclusive: boolean; compoundOrder: number; validFrom: string | null; validTo: string | null };
export type TaxCodeView = { code: string; name: string; accountId: string; versions: TaxVersionView[] };
export type AccountingSetup = { accounts: AccountView[]; chargeCodes: ChargeCodeView[]; taxCodes: TaxCodeView[] };

export function getAccountingSetup(ctx: TenantContext): Promise<AccountingSetup> {
  return withTenant(ctx, async (tx) => {
    const accounts = await tx
      .select({ id: account.id, code: account.code, name: account.name, type: account.type, systemKey: account.systemKey, isActive: account.isActive })
      .from(account)
      .where(and(eq(account.orgId, ctx.orgId), eq(account.propertyId, ctx.propertyId)))
      .orderBy(asc(account.code));
    const charges = await tx
      .select({ id: chargeCode.id, code: chargeCode.code, name: chargeCode.name, category: chargeCode.category, revenueAccountId: chargeCode.revenueAccountId, systemKey: chargeCode.systemKey, isActive: chargeCode.isActive })
      .from(chargeCode)
      .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId)))
      .orderBy(asc(chargeCode.code));
    const versions = await tx
      .select()
      .from(taxCode)
      .where(and(eq(taxCode.orgId, ctx.orgId), eq(taxCode.propertyId, ctx.propertyId)))
      .orderBy(asc(taxCode.compoundOrder), asc(taxCode.code), sql`${taxCode.validFrom} asc nulls first`);
    const rules = await tx
      .select({ chargeCodeId: taxRule.chargeCodeId, code: taxCode.code, slabMin: taxRule.slabMinMinor, slabMax: taxRule.slabMaxMinor })
      .from(taxRule)
      .innerJoin(taxCode, eq(taxCode.id, taxRule.taxCodeId))
      .where(and(eq(taxRule.orgId, ctx.orgId), eq(taxRule.propertyId, ctx.propertyId)))
      .orderBy(asc(taxCode.compoundOrder), asc(taxCode.code), asc(taxRule.slabMinMinor));

    const taxCodes: TaxCodeView[] = [];
    for (const v of versions) {
      let tax = taxCodes.find(t => t.code === v.code);
      if (!tax) {
        tax = { code: v.code, name: v.name, accountId: v.accountId, versions: [] };
        taxCodes.push(tax);
      }
      tax.versions.push({ id: v.id, kind: v.kind, rateBps: v.rateBps, amountMinor: v.amountMinor?.toString() ?? null, inclusive: v.inclusive, compoundOrder: v.compoundOrder, validFrom: v.validFrom, validTo: v.validTo });
    }
    return {
      accounts,
      taxCodes,
      chargeCodes: charges.map((c) => {
        // A rule per tax code version: one entry per code and slab
        const seen = new Set<string>();
        const taxes = rules
          .filter(r => r.chargeCodeId === c.id)
          .map(r => ({ code: r.code, slabMinMinor: r.slabMin?.toString() ?? null, slabMaxMinor: r.slabMax?.toString() ?? null }))
          .filter((t) => {
            const key = `${t.code}|${t.slabMinMinor}|${t.slabMaxMinor}`;
            return seen.has(key) ? false : (seen.add(key), true);
          });
        return { ...c, taxes };
      }),
    };
  });
}

type TrialBalanceRow = {
  accountId: string;
  code: string;
  name: string;
  type: AccountView['type'];
  /** The account's net balance on its side: one of the two is "0". Minor units as strings. */
  debitMinor: string;
  creditMinor: string;
};
export type TrialBalance = {
  asOf: string;
  rows: TrialBalanceRow[];
  totalDebitMinor: string;
  totalCreditMinor: string;
  /** Postings on or before `asOf` not in the journal yet, and their earliest date. */
  waiting: { postings: number; from: string | null };
  /** The latest business date journaled so far. */
  journaledThrough: string | null;
};

/**
 * The trial balance as of a business date (FR-12.3, Unit 4.7): every account with journal activity on or
 * before it, netted to a debit or a credit balance. The two totals are always equal (the journal only
 * holds balanced entries); the page says when postings are still waiting to be journaled.
 */
export function getTrialBalance(ctx: TenantContext, asOf: string): Promise<TrialBalance> {
  return withTenant(ctx, async (tx) => {
    const sums = await tx
      .select({
        accountId: account.id,
        code: account.code,
        name: account.name,
        type: account.type,
        net: sql<string>`sum(${journalLine.debitMinor} - ${journalLine.creditMinor})::text`,
      })
      .from(journalLine)
      .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
      .innerJoin(account, eq(account.id, journalLine.accountId))
      .where(and(eq(journalLine.orgId, ctx.orgId), eq(journalLine.propertyId, ctx.propertyId), lte(journalEntry.businessDate, asOf)))
      .groupBy(account.id, account.code, account.name, account.type)
      .orderBy(asc(account.code));
    let debit = 0n;
    let credit = 0n;
    const rows = sums.map(({ net, ...row }) => {
      const balance = BigInt(net);
      debit += balance > 0n ? balance : 0n;
      credit += balance < 0n ? -balance : 0n;
      return { ...row, debitMinor: (balance > 0n ? balance : 0n).toString(), creditMinor: (balance < 0n ? -balance : 0n).toString() };
    });
    const [waiting] = await tx
      .select({ postings: sql<number>`count(*)::int`, from: sql<string | null>`min(${folioPosting.businessDate})::text` })
      .from(folioPosting)
      .where(and(eq(folioPosting.orgId, ctx.orgId), eq(folioPosting.propertyId, ctx.propertyId), isNull(folioPosting.journalEntryId), lte(folioPosting.businessDate, asOf), ne(folioPosting.amountMinor, 0n)));
    const [last] = await tx
      .select({ date: max(journalEntry.businessDate) })
      .from(journalEntry)
      .where(and(eq(journalEntry.orgId, ctx.orgId), eq(journalEntry.propertyId, ctx.propertyId)));
    return {
      asOf,
      rows,
      totalDebitMinor: debit.toString(),
      totalCreditMinor: credit.toString(),
      waiting: { postings: waiting?.postings ?? 0, from: waiting?.from ?? null },
      journaledThrough: last?.date ?? null,
    };
  });
}
