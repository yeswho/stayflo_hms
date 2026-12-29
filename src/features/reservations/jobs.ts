import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { and, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { postCancellationFee } from '@/features/folio';
import { property, ratePlan } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { emit } from '@/server/outbox';
import { systemContext } from '@/server/systemContext';
import { DEPOSIT_REMINDER_DAYS } from './deposits';
import { groupBlock, groupBlockDeposit, reservation } from './schema';
import { releaseGroupBlock } from './service/groups';

/**
 * `reservation.created`: nothing to do yet. The topic exists so bookings are announced from the start;
 * the confirmation message and the channel manager's availability push (Phase 2) will do their work here.
 */
export const reservationCreated: JobHandler<TopicPayload<'reservation.created'>> = async ({ payload }) =>
  ({ reservationId: payload.reservationId, handled: 'no consumers yet' });

/**
 * `reservation.cancelled` (cancel or no-show): posts `feeMinor` to the reservation's window 1 (Unit 4.2),
 * taxed as the cancellation fee charge code is. A fee taken from a tax-inclusive plan's prices includes
 * its taxes. Idempotent: the folio keeps one fee per reservation, and job_run dedupes the job itself.
 */
export const reservationCancelled: JobHandler<TopicPayload<'reservation.cancelled'>> = async ({ tx, orgId, payload }) => {
  const [booking] = await tx
    .select({ taxInclusive: ratePlan.taxInclusive })
    .from(reservation)
    .innerJoin(ratePlan, eq(ratePlan.id, reservation.ratePlanId))
    .where(and(eq(reservation.orgId, orgId!), eq(reservation.id, payload.reservationId)));
  const result = await postCancellationFee(tx, { orgId: orgId!, propertyId: payload.propertyId }, {
    reservationId: payload.reservationId,
    kind: payload.kind,
    feeMinor: BigInt(payload.feeMinor),
    taxInclusive: booking?.taxInclusive ?? false,
  });
  return { reservationId: payload.reservationId, ...result };
};

/**
 * `group_block.sweep` (platform, hourly; Unit 12.1): for every property, the open group blocks whose release
 * date is before the business date get a `group_block.release`, and blocks with an unreminded deposit due
 * within the reminder window get a `group_block.remind`. Both are idempotent, so a repeated sweep is harmless.
 */
export const groupBlockSweep: JobHandler<TopicPayload<'group_block.sweep'>> = async ({ tx }) => {
  const due = await tx
    .select({ orgId: groupBlock.orgId, propertyId: groupBlock.propertyId, blockId: groupBlock.id })
    .from(groupBlock)
    .innerJoin(property, and(eq(property.orgId, groupBlock.orgId), eq(property.id, groupBlock.propertyId)))
    .where(and(eq(groupBlock.status, 'open'), lt(groupBlock.releaseDate, property.currentBusinessDate)));
  for (const block of due) {
    await emit(tx, 'group_block.release', { propertyId: block.propertyId, blockId: block.blockId }, { orgId: block.orgId, dedupeKey: `release:${block.blockId}` });
  }
  const reminders = await tx
    .selectDistinct({ orgId: groupBlock.orgId, propertyId: groupBlock.propertyId, blockId: groupBlock.id, businessDate: property.currentBusinessDate })
    .from(groupBlockDeposit)
    .innerJoin(groupBlock, and(eq(groupBlock.orgId, groupBlockDeposit.orgId), eq(groupBlock.id, groupBlockDeposit.blockId)))
    .innerJoin(property, and(eq(property.orgId, groupBlock.orgId), eq(property.id, groupBlock.propertyId)))
    .where(and(
      isNull(groupBlockDeposit.remindedAt),
      isNotNull(groupBlock.contactEmail),
      sql`${groupBlockDeposit.dueDate} <= ${property.currentBusinessDate} + ${DEPOSIT_REMINDER_DAYS}::int`,
    ));
  for (const block of reminders) {
    await emit(tx, 'group_block.remind', { propertyId: block.propertyId, blockId: block.blockId }, { orgId: block.orgId, dedupeKey: `remind:${block.blockId}:${block.businessDate}` });
  }
  return { released: due.length, reminded: reminders.length };
};

/** `group_block.release` (tenant): gives the block's unpicked rooms back, audited as the system. */
export const groupBlockRelease: JobHandler<TopicPayload<'group_block.release'>> = async ({ tx, orgId, payload }) => {
  const scope = { orgId: orgId!, propertyId: payload.propertyId };
  const ctx = await systemContext(tx, scope);
  return releaseGroupBlock(ctx, tx, { id: payload.blockId }, entry => recordSystemAudit(tx, scope, entry), { system: true });
};
