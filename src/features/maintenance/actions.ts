'use server';

import { action } from '@/server/action';
import { BlockTicketRoomInput, CreateTicketInput, SetTicketStatusInput, UpdateTicketInput } from './model';
import * as tickets from './service/tickets';

// Maintenance page (/dashboard/[propertySlug]/maintenance, Unit 3.3): reporting needs maintenance.create;
// editing, the flow and taking rooms out of order need maintenance.manage (PRD §3).

export const createTicket = action(
  { name: 'maintenance.create', scope: 'property', permission: 'maintenance.create', input: CreateTicketInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tickets.createTicket(ctx, tx, input, audit),
);

export const updateTicket = action(
  { name: 'maintenance.update', scope: 'property', permission: 'maintenance.manage', input: UpdateTicketInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tickets.updateTicket(ctx, tx, input, audit),
);

export const setTicketStatus = action(
  { name: 'maintenance.set_status', scope: 'property', permission: 'maintenance.manage', input: SetTicketStatusInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tickets.setTicketStatus(ctx, tx, input, audit),
);

export const blockTicketRoom = action(
  { name: 'maintenance.block_room', scope: 'property', permission: 'maintenance.manage', input: BlockTicketRoomInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tickets.blockTicketRoom(ctx, tx, input, audit),
);
