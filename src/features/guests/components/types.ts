import type { GuestDetail, GuestRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';

// Serializable data and action types the guest pages pass from the server to their client components.

export type { GuestDetail, GuestRow };

export type OrgAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;

export type GuestActions = { createGuest: OrgAction; updateGuest: OrgAction; revealGuestPii: OrgAction };

export type GuestLookup = (query: string) => Promise<GuestRow[]>;
