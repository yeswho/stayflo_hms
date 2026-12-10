import type { RotateRoomQrData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { room } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { roomQr } from '../schema';
import 'server-only';

// Room QR codes (FR-20.3, ADR-026, Unit 5.3). A database trigger gives every new room a code; staff only
// ever rotate one. The token is a bearer secret, so it never goes into the audit log.

type Audit = (entry: AuditEntry) => Promise<void>;

/** The tenant behind a scanned code, if it belongs to an active room at an active property. */
export type RoomQrRef = { orgId: string; propertyId: string; roomId: string };

/** A token's shape: anything else is not looked up at all. */
const TOKEN = /^[\w-]{43}$/;

/** 32 random bytes, base64url: the same format the migration's `stayflo_new_room_token()` produces. */
const newRoomToken = () => randomBytes(32).toString('base64url');

/**
 * Resolves a scanned token through `stayflo_resolve_room_qr`, the one `SECURITY DEFINER` door into a tenant
 * for a public page. Call it in `withAnonymous`; everything after runs in `withTenant` for the returned org.
 */
export async function resolveRoomQr(tx: DbExecutor, token: string): Promise<RoomQrRef | null> {
  if (!TOKEN.test(token)) {
    return null;
  }
  const result = await tx.execute(sql`select org_id, property_id, room_id from stayflo_resolve_room_qr(${token})`);
  // node-postgres and PGlite both return `{ rows }`
  const [row] = (result as unknown as { rows: { org_id: string; property_id: string; room_id: string }[] }).rows;
  return row ? { orgId: row.org_id, propertyId: row.property_id, roomId: row.room_id } : null;
}

/** Replaces a room's code. The old printout stops resolving in the same commit. */
export async function rotateRoomQr(ctx: TenantContext, tx: DbExecutor, input: RotateRoomQrData, audit: Audit) {
  const [target] = await tx
    .select({ id: room.id, number: room.number })
    .from(room)
    .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.id, input.roomId)));
  if (!target) {
    throw new DomainError('NOT_FOUND', 'This room does not exist at this property.');
  }
  const rotatedAt = new Date();
  await tx
    .insert(roomQr)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, roomId: target.id, token: newRoomToken(), rotatedAt, rotatedBy: ctx.userId })
    .onConflictDoUpdate({ target: roomQr.roomId, set: { token: sql`excluded.token`, rotatedAt, rotatedBy: ctx.userId } });
  await audit({ action: 'room_qr.rotated', entityType: 'room', entityId: target.id, after: { number: target.number } });
  return { roomId: target.id };
}
