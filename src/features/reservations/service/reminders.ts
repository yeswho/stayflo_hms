import type { DbExecutor } from '@/server/db';
import { and, eq, inArray } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { addDays } from '@/utils/BusinessDate';
import { DEPOSIT_REMINDER_DAYS, depositStatus, depositsToRemind } from '../deposits';
import { groupBlock, groupBlockDeposit } from '../schema';
import { groupPaidMinor } from './groups';
import 'server-only';

// What the deposit reminder of a group block says (Unit 12.1). The notifications feature renders and sends
// it (`group_block.remind`), as it does the website's booking emails.

type Scope = { orgId: string; propertyId: string };

/**
 * The deposits a group's contact should be reminded of now: not fully paid, due within the reminder window,
 * not reminded before. `handled` also lists the ones paid in the meantime, so they aren't looked at again.
 * Null when the block has no contact email.
 */
export async function depositReminderIn(tx: DbExecutor, scope: Scope, blockId: string) {
  const [block] = await tx
    .select({ name: groupBlock.name, folioId: groupBlock.folioId, contactName: groupBlock.contactName, contactEmail: groupBlock.contactEmail, hotel: property.name, currency: property.currency, businessDate: property.currentBusinessDate })
    .from(groupBlock)
    .innerJoin(property, and(eq(property.orgId, groupBlock.orgId), eq(property.id, groupBlock.propertyId)))
    .where(and(eq(groupBlock.orgId, scope.orgId), eq(groupBlock.propertyId, scope.propertyId), eq(groupBlock.id, blockId)));
  if (!block?.contactEmail) {
    return null;
  }
  const schedule = await tx
    .select({ id: groupBlockDeposit.id, dueDate: groupBlockDeposit.dueDate, amountMinor: groupBlockDeposit.amountMinor, label: groupBlockDeposit.label, remindedAt: groupBlockDeposit.remindedAt })
    .from(groupBlockDeposit)
    .where(and(eq(groupBlockDeposit.orgId, scope.orgId), eq(groupBlockDeposit.blockId, blockId)));
  const status = depositStatus(schedule, await groupPaidMinor(tx, scope, block.folioId), block.businessDate);
  const remindFrom = addDays(block.businessDate, DEPOSIT_REMINDER_DAYS);
  const handled = status.lines.filter(l => l.remindedAt === null && l.dueDate <= remindFrom);
  return {
    to: block.contactEmail,
    contactName: block.contactName,
    group: block.name,
    hotel: block.hotel,
    currency: block.currency,
    due: depositsToRemind(status.lines, remindFrom).map(l => ({ id: l.id, dueDate: l.dueDate, label: l.label, owedMinor: l.amountMinor - l.paidMinor })),
    handled: handled.map(l => l.id),
  };
}

/** Records that these deposits' reminder went (or wasn't needed), so the sweep stops picking them. */
export async function markDepositsReminded(tx: DbExecutor, scope: Scope, ids: string[]) {
  if (ids.length > 0) {
    await tx.update(groupBlockDeposit).set({ remindedAt: new Date() }).where(and(eq(groupBlockDeposit.orgId, scope.orgId), inArray(groupBlockDeposit.id, ids)));
  }
}
