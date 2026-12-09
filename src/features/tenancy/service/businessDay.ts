import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { businessDay } from '../schema';
import 'server-only';

// The business day's status machine (ARCHITECTURE §6.3, Unit 4.9): open → auditing → closed, forward only.
// The database enforces it too (trigger `business_day_transition`); this is the service night audit
// (Unit 4.10) calls, which also refuses a day that isn't in the expected state.

type Scope = { orgId: string; propertyId: string };
type DayStatus = 'open' | 'auditing' | 'closed';

const NEXT: Record<DayStatus, DayStatus | null> = { open: 'auditing', auditing: 'closed', closed: null };

/** The day's status, or null when the property has no such business day. */
export async function businessDayStatus(tx: DbExecutor, scope: Scope, date: string): Promise<DayStatus | null> {
  const [row] = await tx
    .select({ status: businessDay.status })
    .from(businessDay)
    .where(and(eq(businessDay.orgId, scope.orgId), eq(businessDay.propertyId, scope.propertyId), eq(businessDay.businessDate, date)));
  return row?.status ?? null;
}

/**
 * Moves a business day one step forward (`auditing` when an audit starts, `closed` when it closes),
 * only from the state before it. Two audits racing: the second finds the day already moved (CONFLICT).
 */
export async function advanceBusinessDay(tx: DbExecutor, scope: Scope, date: string, to: 'auditing' | 'closed', userId: string) {
  const from = (Object.keys(NEXT) as DayStatus[]).find(status => NEXT[status] === to)!;
  const [moved] = await tx
    .update(businessDay)
    .set(to === 'closed' ? { status: to, closedAt: new Date(), closedBy: userId } : { status: to })
    .where(and(eq(businessDay.orgId, scope.orgId), eq(businessDay.propertyId, scope.propertyId), eq(businessDay.businessDate, date), eq(businessDay.status, from)))
    .returning({ status: businessDay.status });
  if (!moved) {
    throw new DomainError('CONFLICT', `Business day ${date} isn't ${from}.`, { fieldErrors: { businessDate: [(await businessDayStatus(tx, scope, date)) ?? 'missing'] } });
  }
  return moved.status;
}
