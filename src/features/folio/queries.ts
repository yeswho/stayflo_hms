import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { chargeCode, taxCode, taxRule } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { folio, folioPosting } from './schema';
import 'server-only';

// Folio reads (Unit 4.2). Money crosses to the page as minor units in strings (bigint isn't JSON).

export type PostingView = {
  id: string;
  businessDate: string;
  kind: 'charge' | 'tax' | 'payment' | 'refund' | 'adjustment' | 'transfer';
  description: string;
  quantity: number;
  unitAmountMinor: string;
  amountMinor: string;
  taxInclusive: boolean;
  chargeCode: string | null;
  parentPostingId: string | null;
  reversesPostingId: string | null;
  /** The reversal of this line, if it has been reversed. */
  reversedBy: string | null;
  reason: string | null;
  source: string;
  createdAt: string;
};
export type FolioWindow = {
  id: string;
  windowNo: number;
  payeeType: 'guest' | 'company';
  payeeName: string;
  payeePan: string | null;
  status: 'open' | 'settled' | 'closed';
  balanceMinor: string;
  postings: PostingView[];
};

/** A reservation's windows, or one house account, each with its postings in order and its balance. */
export function getFolios(ctx: TenantContext, which: { reservationId: string } | { folioId: string }): Promise<FolioWindow[]> {
  return withTenant(ctx, async (tx) => {
    const windows = await tx
      .select()
      .from(folio)
      .where(and(
        eq(folio.orgId, ctx.orgId),
        eq(folio.propertyId, ctx.propertyId),
        'reservationId' in which ? eq(folio.reservationId, which.reservationId) : eq(folio.id, which.folioId),
      ))
      .orderBy(asc(folio.windowNo));
    if (windows.length === 0) {
      return [];
    }
    const rows = await tx
      .select({
        id: folioPosting.id,
        folioId: folioPosting.folioId,
        businessDate: folioPosting.businessDate,
        kind: folioPosting.kind,
        description: folioPosting.description,
        quantity: folioPosting.quantity,
        unitAmountMinor: folioPosting.unitAmountMinor,
        amountMinor: folioPosting.amountMinor,
        taxInclusive: folioPosting.taxInclusive,
        chargeCode: chargeCode.code,
        parentPostingId: folioPosting.parentPostingId,
        reversesPostingId: folioPosting.reversesPostingId,
        reason: folioPosting.reason,
        source: folioPosting.source,
        createdAt: folioPosting.createdAt,
      })
      .from(folioPosting)
      .leftJoin(chargeCode, eq(chargeCode.id, folioPosting.chargeCodeId))
      .leftJoin(taxCode, eq(taxCode.id, folioPosting.taxCodeId))
      .where(and(eq(folioPosting.orgId, ctx.orgId), inArray(folioPosting.folioId, windows.map(w => w.id))))
      // A charge and its taxes share a transaction (created_at); the charge first, then taxes in compound order
      .orderBy(asc(folioPosting.createdAt), sql`${folioPosting.parentPostingId} nulls first`, sql`${taxCode.compoundOrder} nulls first`, asc(taxCode.code), asc(folioPosting.id));
    const reversedBy = new Map(rows.filter(r => r.reversesPostingId).map(r => [r.reversesPostingId!, r.id]));

    return windows.map((w) => {
      const own = rows.filter(r => r.folioId === w.id);
      return {
        id: w.id,
        windowNo: w.windowNo,
        payeeType: w.payeeType,
        payeeName: w.payeeName,
        payeePan: w.payeePan,
        status: w.status,
        balanceMinor: own.reduce((sum, r) => sum + r.amountMinor, 0n).toString(),
        postings: own.map(({ folioId: _folio, ...r }) => ({
          ...r,
          unitAmountMinor: r.unitAmountMinor.toString(),
          amountMinor: r.amountMinor.toString(),
          reversedBy: reversedBy.get(r.id) ?? null,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });
  });
}

export type PostableCharge = { id: string; code: string; name: string; category: string; taxes: string[] };

/** Active charge codes to post, with the tax codes they carry today. */
export function getPostableCharges(ctx: TenantContext): Promise<PostableCharge[]> {
  return withTenant(ctx, async (tx) => {
    const codes = await tx
      .select({ id: chargeCode.id, code: chargeCode.code, name: chargeCode.name, category: chargeCode.category })
      .from(chargeCode)
      .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.isActive, true)))
      .orderBy(asc(chargeCode.code));
    const rules = await tx
      .select({ chargeCodeId: taxRule.chargeCodeId, code: taxCode.code, order: taxCode.compoundOrder })
      .from(taxRule)
      .innerJoin(taxCode, eq(taxCode.id, taxRule.taxCodeId))
      .where(and(
        eq(taxRule.orgId, ctx.orgId),
        eq(taxRule.propertyId, ctx.propertyId),
        or(isNull(taxCode.validFrom), lte(taxCode.validFrom, ctx.businessDate)),
        or(isNull(taxCode.validTo), gt(taxCode.validTo, ctx.businessDate)),
      ))
      .orderBy(asc(taxCode.compoundOrder), asc(taxCode.code));
    return codes.map(c => ({ ...c, taxes: [...new Set(rules.filter(r => r.chargeCodeId === c.id).map(r => r.code))] }));
  });
}

export type HouseAccountRow = { id: string; payeeName: string; payeePan: string | null; status: 'open' | 'settled' | 'closed'; balanceMinor: string; createdAt: string };

/** House accounts (folios without a reservation), newest first, with balances (FR-10.6). */
export function getHouseAccounts(ctx: TenantContext): Promise<HouseAccountRow[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: folio.id,
        payeeName: folio.payeeName,
        payeePan: folio.payeePan,
        status: folio.status,
        createdAt: folio.createdAt,
        balance: sql<string>`coalesce((select sum(p.amount_minor) from folio_posting p where p.folio_id = ${folio}.id), 0)::text`,
      })
      .from(folio)
      .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), isNull(folio.reservationId)))
      .orderBy(desc(folio.createdAt))
      .limit(200);
    return rows.map(({ balance, createdAt, ...r }) => ({ ...r, balanceMinor: balance, createdAt: createdAt.toISOString() }));
  });
}
