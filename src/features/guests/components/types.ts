import type { GuestDetail, GuestRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';

// Serializable data and action types the guest pages pass from the server to their client components.

export type { GuestDetail, GuestRow };

export type OrgAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;

export type GuestActions = { createGuest: OrgAction; updateGuest: OrgAction; revealGuestPii: OrgAction; idScans?: GuestIdScanActions };

/** ID scan uploads and views for the guest form; `upload` is null without file storage. */
export type GuestIdScanActions = {
  upload: ((input: { contentType: string; bytes: number }) => Promise<{ key: string; url: string } | null>) | null;
  open: OrgAction;
};

export type GuestLookup = (query: string) => Promise<GuestRow[]>;
