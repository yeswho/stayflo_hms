// Shapes of the generated action catalog (actionCatalog.json, built by actionCatalogSource.ts).

export type ActionField = { name: string; type: string; optional: boolean };

export type ActionEntry = {
  /** Unique: the action's name, or `<feature>.fn.<export>` for a plain server function. */
  id: string;
  name: string;
  /** staff: `action()`; platform: `platformAction()`; guest: `guestAction()` (room QR, website); partner: `partnerAction()` (partner portal); function: any other 'use server' export. */
  kind: 'staff' | 'platform' | 'guest' | 'partner' | 'function';
  feature: string;
  /** property or org for staff actions; platform, guest or partner for those kinds; null for a function. */
  scope: string | null;
  /** The permission the wrapper checks; null for guest actions and functions (they check their own). */
  permission: string | null;
  /** Whether a retry with the same idempotency key replays the first result. */
  idempotent: boolean;
  exportName: string;
  file: string;
  line: number;
  /** For an action, what the handler receives after Zod; for a function, its parameters. */
  input: ActionField[];
};
