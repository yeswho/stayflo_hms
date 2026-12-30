import * as z from 'zod';

// Maintenance tickets (PRD FR-9.4, Unit 3.3).

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/**
 * The ticket flow: work starts, the fix is done (resolved), and someone confirms it and closes it. A
 * resolved ticket can be reopened if the fix didn't hold. Any ticket not closed can be closed outright
 * (a duplicate, or not needed). Closed is final.
 */
export const TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: ['in_progress', 'resolved', 'closed'],
  in_progress: ['open', 'resolved', 'closed'],
  resolved: ['in_progress', 'closed'],
  closed: [],
};

const optionalText = (max: number) => z.preprocess(
  value => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().max(max).nullable(),
);

/** Out of order for these nights, [from, to) like a stay. */
const BlockNights = z.object({ from: z.iso.date(), to: z.iso.date() }).refine(v => v.to > v.from, { path: ['to'], message: 'After the start' });

const ticketFields = {
  title: z.string().trim().min(3).max(120),
  description: optionalText(2000),
  priority: z.enum(PRIORITIES),
  /** A manager's choice; others leave it null. */
  assignedTo: z.string().min(1).max(100).nullable(),
};

export const CreateTicketInput = z.object({
  roomId: z.uuid().nullable(),
  /** A fault in an event venue (Settings → Venues), and the item of its equipment, if it is about one. */
  venueId: z.uuid().nullable().default(null),
  venueEquipmentId: z.uuid().nullable().default(null),
  asset: optionalText(80),
  ...ticketFields,
  /** Take the room out of order now (maintenance.manage and room.block). */
  block: BlockNights.nullable(),
}).superRefine((value, ctx) => {
  if (!value.roomId && !value.asset && !value.venueId) {
    ctx.addIssue({ code: 'custom', path: ['roomId'], message: 'Choose a room or name what needs fixing' });
  }
  if (value.venueId && value.roomId) {
    ctx.addIssue({ code: 'custom', path: ['venueId'], message: 'A room or a venue, not both' });
  }
  if (value.venueEquipmentId && !value.venueId) {
    ctx.addIssue({ code: 'custom', path: ['venueEquipmentId'], message: 'An item of a venue' });
  }
  if (value.block && !value.roomId) {
    ctx.addIssue({ code: 'custom', path: ['block'], message: 'Only a room can be taken out of order' });
  }
});
export type CreateTicketData = z.output<typeof CreateTicketInput>;

export const UpdateTicketInput = z.object({ id: z.uuid(), ...ticketFields });
export type UpdateTicketData = z.output<typeof UpdateTicketInput>;

export const SetTicketStatusInput = z.object({
  id: z.uuid(),
  /** The status the user saw. */
  from: z.enum(TICKET_STATUSES),
  to: z.enum(TICKET_STATUSES),
}).refine(v => TICKET_TRANSITIONS[v.from].includes(v.to), { path: ['to'], message: 'transition' });
export type SetTicketStatusData = z.output<typeof SetTicketStatusInput>;

/**
 * A ticket for a room already out of order by a plain room block (from the Room board or Room blocks
 * page): the ticket takes over the block, so resolving or closing it puts the room back in service.
 */
export const TicketForBlockInput = z.object({ blockId: z.uuid(), ...ticketFields });
export type TicketForBlockData = z.output<typeof TicketForBlockInput>;

/**
 * A room taken out of order with a ticket for it in one step (the Room blocks sheet): the block's fields
 * (out of order, [from, to)) and the ticket's priority; the ticket's title is the block's reason.
 */
export const BlockWithTicketInput = z.object({
  roomId: z.uuid(),
  from: z.iso.date(),
  to: z.iso.date(),
  reason: z.string().trim().min(3).max(500),
  priority: z.enum(PRIORITIES),
}).refine(v => v.to > v.from, { path: ['to'], message: 'After the start' });
export type BlockWithTicketData = z.output<typeof BlockWithTicketInput>;

export const BlockTicketRoomInput = z.object({ id: z.uuid(), from: z.iso.date(), to: z.iso.date() }).refine(v => v.to > v.from, { path: ['to'], message: 'After the start' });
export type BlockTicketRoomData = z.output<typeof BlockTicketRoomInput>;
