import type { PortalSearch } from './model';
import type { PartnerContext } from '@/server/partner-action';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import { itemsOf } from '@/features/city-ledger';
import { availabilityIn } from '@/features/rates';
import { companyAccount, guest, ratePlan, reservation, roomType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { addDays } from '@/utils/BusinessDate';
import { partnerMember, ratePlanAccount } from './schema';
import { exposureOf, partnerActor, taxedTotals } from './service/portal';
import 'server-only';

// Reads for the partner portal (Unit 12.2) and for its staff side on the company account's page. Portal
// reads run with the partner_scope policies on: a query here can't see another account's rows.

export type PartnerUserRow = { id: string; name: string; email: string; status: 'invited' | 'active' | 'revoked'; claimedAt: string | null; createdAt: string };
type AccountPlanRow = { id: string; code: string; name: string; isPrivate: boolean; linked: boolean };
export type PartnerAccess = { users: PartnerUserRow[]; plans: AccountPlanRow[] };

/** The account page's portal section: who may sign in, and every active plan with whether the account has it. */
export function getPartnerAccess(ctx: TenantContext, companyAccountId: string): Promise<PartnerAccess> {
  return withTenant(ctx, async (tx) => {
    const users = await tx
      .select({ id: partnerMember.id, name: partnerMember.name, email: partnerMember.email, status: partnerMember.status, claimedAt: partnerMember.claimedAt, createdAt: partnerMember.createdAt })
      .from(partnerMember)
      .where(and(eq(partnerMember.orgId, ctx.orgId), eq(partnerMember.propertyId, ctx.propertyId), eq(partnerMember.companyAccountId, companyAccountId)))
      .orderBy(sql`${partnerMember.status} = 'revoked'`, asc(partnerMember.name));
    const plans = await tx
      .select({ id: ratePlan.id, code: ratePlan.code, name: ratePlan.name, isPrivate: ratePlan.isPrivate, linked: sql<boolean>`${ratePlanAccount.ratePlanId} is not null` })
      .from(ratePlan)
      .leftJoin(ratePlanAccount, and(eq(ratePlanAccount.ratePlanId, ratePlan.id), eq(ratePlanAccount.companyAccountId, companyAccountId)))
      .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.isActive, true)))
      .orderBy(asc(ratePlan.sort), asc(ratePlan.code));
    return {
      users: users.map(u => ({ ...u, claimedAt: u.claimedAt?.toISOString() ?? null, createdAt: u.createdAt.toISOString() })),
      plans,
    };
  });
}

export type PortalBooking = {
  id: string;
  confirmationNo: string;
  guestName: string;
  roomType: string;
  plan: string;
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  status: 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';
  totalMinor: string;
  version: number;
  specialRequests: string | null;
};

type PortalItem = { id: string; date: string; dueDate: string; description: string; amountMinor: string; openMinor: string; creditMinor: string; netMinor: string };

export type PortalOverview = {
  hotel: string;
  account: { name: string; kind: 'company' | 'ota' | 'agency'; commissionBps: number; paymentTermsDays: number; creditLimitMinor: string | null; availableMinor: string | null };
  currency: string;
  businessDate: string;
  timezone: string;
  bookings: PortalBooking[];
  items: PortalItem[];
  totals: { openMinor: string; creditMinor: string; netMinor: string };
};

/** How far back the portal lists bookings that have ended. */
const PAST_DAYS = 90;

/** The portal's page: the account, its bookings (upcoming first, then the last 90 days) and what it owes. */
export function getPortalOverview(ctx: PartnerContext): Promise<PortalOverview> {
  return withTenant(ctx, async (tx) => {
    const actor = await partnerActor(tx, ctx);
    const [account] = await tx
      .select({ name: companyAccount.name, kind: companyAccount.kind, commissionBps: companyAccount.commissionBps, paymentTermsDays: companyAccount.paymentTermsDays, creditLimitMinor: companyAccount.creditLimitMinor })
      .from(companyAccount)
      .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.id, ctx.partnerAccountId)));
    const rows = await tx
      .select({
        id: reservation.id,
        confirmationNo: reservation.confirmationNo,
        firstName: guest.firstName,
        lastName: guest.lastName,
        roomType: roomType.name,
        plan: ratePlan.name,
        arrival: reservation.arrival,
        departure: reservation.departure,
        adults: reservation.adults,
        children: reservation.children,
        status: reservation.status,
        version: reservation.version,
        specialRequests: reservation.specialRequests,
      })
      .from(reservation)
      .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
      .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
      .innerJoin(ratePlan, eq(ratePlan.id, reservation.ratePlanId))
      .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.companyAccountId, ctx.partnerAccountId), gte(reservation.departure, addDays(actor.businessDate, -PAST_DAYS))))
      .orderBy(sql`${reservation.departure} < ${actor.businessDate}`, asc(reservation.arrival), desc(reservation.createdAt))
      .limit(200);
    const items = await itemsOf(tx, ctx, ctx.partnerAccountId, { openOnly: true });
    const exposure = await exposureOf(tx, actor, ctx.partnerAccountId);
    const totals = await taxedTotals(tx, actor, rows.map(row => row.id));
    const limit = account?.creditLimitMinor ?? null;
    const sum = (pick: (item: (typeof items)[number]) => bigint) => items.reduce((total, item) => total + pick(item), 0n).toString();
    return {
      hotel: actor.propertyName,
      account: {
        name: account?.name ?? ctx.accountName,
        kind: account?.kind ?? ctx.accountKind,
        commissionBps: account?.commissionBps ?? 0,
        paymentTermsDays: account?.paymentTermsDays ?? 0,
        creditLimitMinor: limit?.toString() ?? null,
        availableMinor: limit === null ? null : (limit > exposure ? limit - exposure : 0n).toString(),
      },
      currency: actor.currency,
      businessDate: actor.businessDate,
      timezone: actor.timezone,
      bookings: rows.map(({ firstName, lastName, ...row }) => ({ ...row, guestName: `${firstName} ${lastName}`.trim(), totalMinor: (totals.get(row.id) ?? 0n).toString() })),
      items: items.map(item => ({ id: item.id, date: item.businessDate, dueDate: item.dueDate, description: item.description, amountMinor: item.amountMinor.toString(), openMinor: item.openMinor.toString(), creditMinor: item.creditMinor.toString(), netMinor: item.netMinor.toString() })),
      totals: { openMinor: sum(item => item.openMinor), creditMinor: sum(item => item.creditMinor), netMinor: sum(item => item.netMinor) },
    };
  });
}

export type PortalOffer = { roomTypeId: string; roomType: string; maxOccupancy: number; remaining: number; plans: Array<{ id: string; code: string; name: string; mealPlan: string; totalMinor: string | null; problems: string[] }> };

/** The portal's search: every room type with rooms left and the account's own plans quoted for the stay. */
export function searchPortal(ctx: PartnerContext, search: PortalSearch) {
  return withTenant(ctx, async (tx) => {
    const actor = await partnerActor(tx, ctx);
    const found = await availabilityIn(tx, actor, search, undefined, { accountId: ctx.partnerAccountId });
    if (!found.ok) {
      return { ok: false as const, reason: found.reason, date: found.date };
    }
    const offers: PortalOffer[] = found.types
      .filter(type => type.plans.length > 0)
      .map(type => ({
        roomTypeId: type.id,
        roomType: type.name,
        maxOccupancy: type.maxOccupancy,
        remaining: type.remaining,
        plans: type.plans.map(plan => ({
          id: plan.id,
          code: plan.code,
          name: plan.name,
          mealPlan: plan.mealPlan,
          totalMinor: plan.quote.ok ? plan.quote.totalMinor.toString() : null,
          problems: plan.quote.ok ? [] : [...new Set(plan.quote.problems.map(p => p.reason))],
        })),
      }));
    return { ok: true as const, nights: found.nights, currency: found.currency, offers };
  });
}
