import type { LinkGroupData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, ne } from 'drizzle-orm';
import { groupBlock } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { event } from '../schema';
import { lockEvent } from './events';
import 'server-only';

// The group block of an event's overnight guests (Unit 14.4, FR-27.4). Rooms stay in the room system and
// halls in the event system; the link only lets each page show the other. A block serves one event. The
// link doesn't change the event's version, so an open event form still saves.

type Audit = (entry: AuditEntry) => Promise<void>;

export async function linkGroup(ctx: TenantContext, tx: DbExecutor, input: LinkGroupData, audit: Audit) {
  const ev = await lockEvent(tx, ctx, input.id);
  if (ev.status === 'cancelled' || ev.status === 'lost') {
    throw new DomainError('CONFLICT', 'This event is over; its group block can\'t change.', { fieldErrors: { status: [ev.status] } });
  }
  if (input.groupBlockId) {
    const [block] = await tx
      .select({ id: groupBlock.id })
      .from(groupBlock)
      .where(and(eq(groupBlock.orgId, ctx.orgId), eq(groupBlock.propertyId, ctx.propertyId), eq(groupBlock.id, input.groupBlockId)));
    if (!block) {
      throw new DomainError('NOT_FOUND', 'This group block does not exist at this property.', { fieldErrors: { groupBlockId: ['not_found'] } });
    }
    const [other] = await tx
      .select({ eventNo: event.eventNo, name: event.name })
      .from(event)
      .where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), eq(event.groupBlockId, input.groupBlockId), ne(event.id, ev.id)));
    if (other) {
      throw new DomainError('CONFLICT', `This group block is linked to event ${other.eventNo} (${other.name}).`, { fieldErrors: { groupBlockId: ['taken'], eventNo: [String(other.eventNo)], eventName: [other.name] } });
    }
  }
  await tx.update(event).set({ groupBlockId: input.groupBlockId }).where(eq(event.id, ev.id));
  await audit({ action: 'event.link_group', entityType: 'event', entityId: ev.id, before: { groupBlockId: ev.groupBlockId }, after: { groupBlockId: input.groupBlockId } });
  return { id: ev.id, groupBlockId: input.groupBlockId };
}
