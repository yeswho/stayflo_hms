import type { KotItem } from './service/kotItems';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { chargeCode, reservation, taxCode, taxRule } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { folio, folioPosting, payment, routingRule } from './schema';
import { kotItemsFor } from './service/kotItems';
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
  /** A line moving a charge off this folio (Unit 4.3). */
  movesPostingId: string | null;
  /** This charge was moved off this folio: the line that moved it. */
  movedBy: string | null;
  /** For a move in or out: the window on the other side. */
  counterpart: { windowNo: number; payeeName: string; confirmationNo: string | null } | null;
  /** For a payment or refund line (Unit 4.4). */
  payment: PaymentView | null;
  /** For a room-service charge: the menu items behind it, as the invoice prints them. */
  items: KotItem[] | null;
};
export type PaymentView = {
  id: string;
  method: 'cash' | 'card_terminal' | 'bank' | 'khalti' | 'fonepay' | 'other' | 'stripe' | 'razorpay';
  reference: string | null;
  cardLast4: string | null;
  originalAmountMinor: string | null;
  originalCurrency: string | null;
  fxRate: string | null;
  /** For a payment: what has been refunded of it so far. */
  refundedMinor: string;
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
        sourceRef: folioPosting.sourceRef,
        transferId: folioPosting.transferId,
        movesPostingId: folioPosting.movesPostingId,
        createdAt: folioPosting.createdAt,
        paymentId: payment.id,
        paymentMethod: payment.method,
        paymentReference: payment.reference,
        paymentLast4: payment.cardLast4,
        paymentOriginal: payment.originalAmountMinor,
        paymentOriginalCurrency: payment.originalCurrency,
        paymentFxRate: payment.fxRate,
        refundsPaymentId: payment.refundsPaymentId,
      })
      .from(folioPosting)
      .leftJoin(chargeCode, eq(chargeCode.id, folioPosting.chargeCodeId))
      .leftJoin(taxCode, eq(taxCode.id, folioPosting.taxCodeId))
      .leftJoin(payment, eq(payment.postingId, folioPosting.id))
      .where(and(eq(folioPosting.orgId, ctx.orgId), inArray(folioPosting.folioId, windows.map(w => w.id))))
      // A charge and its taxes share a transaction (created_at); the charge first, then taxes in compound order
      .orderBy(asc(folioPosting.createdAt), sql`${folioPosting.parentPostingId} nulls first`, sql`${taxCode.compoundOrder} nulls first`, asc(taxCode.code), asc(folioPosting.id));
    const reversedBy = new Map(rows.filter(r => r.reversesPostingId).map(r => [r.reversesPostingId!, r.id]));
    const refunded = new Map<string, bigint>();
    for (const row of rows) {
      if (row.refundsPaymentId) {
        refunded.set(row.refundsPaymentId, (refunded.get(row.refundsPaymentId) ?? 0n) + row.amountMinor);
      }
    }
    const movedBy = new Map(rows.filter(r => r.movesPostingId).map(r => [r.movesPostingId!, r.id]));
    // The other side of each move: the moved line's folio for a move in, the copy's folio for a move out
    const transferIds = [...new Set(rows.filter(r => r.transferId && !r.parentPostingId).map(r => r.transferId!))];
    const sides = transferIds.length === 0
      ? []
      : await tx
          .select({ id: folioPosting.id, transferId: folioPosting.transferId, sourceRef: folioPosting.sourceRef, movesPostingId: folioPosting.movesPostingId, windowNo: folio.windowNo, payeeName: folio.payeeName, confirmationNo: reservation.confirmationNo })
          .from(folioPosting)
          .innerJoin(folio, eq(folio.id, folioPosting.folioId))
          .leftJoin(reservation, eq(reservation.id, folio.reservationId))
          .where(and(eq(folioPosting.orgId, ctx.orgId), inArray(folioPosting.transferId, transferIds), isNull(folioPosting.parentPostingId)));
    const origins = await (async () => {
      const refs = [...new Set(rows.filter(r => r.transferId && !r.movesPostingId && !r.parentPostingId).map(r => r.sourceRef!))];
      return refs.length === 0
        ? []
        : tx
            .select({ id: folioPosting.id, windowNo: folio.windowNo, payeeName: folio.payeeName, confirmationNo: reservation.confirmationNo })
            .from(folioPosting)
            .innerJoin(folio, eq(folio.id, folioPosting.folioId))
            .leftJoin(reservation, eq(reservation.id, folio.reservationId))
            .where(and(eq(folioPosting.orgId, ctx.orgId), inArray(folioPosting.id, refs)));
    })();
    // Room-service charges, delivered here or moved in: the items behind them (the invoice uses the same helper)
    const items = await kotItemsFor(tx, ctx, rows
      .filter(r => !r.parentPostingId && !r.reversesPostingId && !r.movesPostingId && (r.source === 'restaurant' || r.source === 'transfer'))
      .map(r => r.id));
    const counterpartOf = (r: (typeof rows)[number]) => {
      if (!r.transferId || r.parentPostingId) {
        return null;
      }
      const other = r.movesPostingId
        ? sides.find(x => x.transferId === r.transferId && x.sourceRef === r.sourceRef && !x.movesPostingId)
        : origins.find(x => x.id === r.sourceRef);
      return other ? { windowNo: other.windowNo, payeeName: other.payeeName, confirmationNo: other.confirmationNo } : null;
    };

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
        postings: own.map((row) => {
          const { folioId: _folio, sourceRef: _ref, transferId: _transfer, paymentId, paymentMethod, paymentReference, paymentLast4, paymentOriginal, paymentOriginalCurrency, paymentFxRate, refundsPaymentId: _refunds, ...r } = row;
          return {
            ...r,
            unitAmountMinor: r.unitAmountMinor.toString(),
            amountMinor: r.amountMinor.toString(),
            reversedBy: reversedBy.get(r.id) ?? null,
            movedBy: movedBy.get(r.id) ?? null,
            counterpart: counterpartOf(row),
            payment: paymentId && paymentMethod
              ? {
                  id: paymentId,
                  method: paymentMethod,
                  reference: paymentReference,
                  cardLast4: paymentLast4,
                  originalAmountMinor: paymentOriginal?.toString() ?? null,
                  originalCurrency: paymentOriginalCurrency,
                  fxRate: paymentFxRate,
                  refundedMinor: (refunded.get(paymentId) ?? 0n).toString(),
                }
              : null,
            items: items.get(r.id) ?? null,
            createdAt: r.createdAt.toISOString(),
          };
        }),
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

export type RoutingRuleView = {
  id: string;
  match: { kind: 'all' } | { kind: 'category'; category: string } | { kind: 'code'; code: string; name: string };
  targetFolioId: string;
  targetWindowNo: number;
  targetPayee: string;
  validFrom: string | null;
  validTo: string | null;
};

/** A reservation's routing rules (Unit 4.3), most specific first. */
export function getRoutingRules(ctx: TenantContext, reservationId: string): Promise<RoutingRuleView[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: routingRule.id,
        category: routingRule.matchCategory,
        codeId: routingRule.matchChargeCodeId,
        code: chargeCode.code,
        codeName: chargeCode.name,
        targetFolioId: routingRule.targetFolioId,
        targetWindowNo: folio.windowNo,
        targetPayee: folio.payeeName,
        validFrom: routingRule.validFrom,
        validTo: routingRule.validTo,
      })
      .from(routingRule)
      .innerJoin(folio, eq(folio.id, routingRule.targetFolioId))
      .leftJoin(chargeCode, eq(chargeCode.id, routingRule.matchChargeCodeId))
      .where(and(eq(routingRule.orgId, ctx.orgId), eq(routingRule.propertyId, ctx.propertyId), eq(routingRule.reservationId, reservationId)))
      .orderBy(sql`${routingRule.matchChargeCodeId} is null`, sql`${routingRule.matchCategory} is null`, sql`${routingRule.validFrom} nulls first`);
    return rows.map(r => ({
      id: r.id,
      match: r.codeId ? { kind: 'code' as const, code: r.code ?? '', name: r.codeName ?? '' } : r.category ? { kind: 'category' as const, category: r.category } : { kind: 'all' as const },
      targetFolioId: r.targetFolioId,
      targetWindowNo: r.targetWindowNo,
      targetPayee: r.targetPayee,
      validFrom: r.validFrom,
      validTo: r.validTo,
    }));
  });
}
