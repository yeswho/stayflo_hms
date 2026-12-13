import type { GuestAddress } from './schema';
import type { OrgContext } from '@/server/tenant';
import { and, asc, desc, eq, or, sql } from 'drizzle-orm';
import { reservation } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { can } from '@/server/rbac';
import { parseGuestSearch } from './model';
import { guest } from './schema';
import 'server-only';

// Guest reads (FR-5.2). Never return the PII columns from here: they leave the database only through
// the audited revealGuestPii action.

export type GuestRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  nationality: string | null;
  company: string | null;
  vip: boolean;
  createdAt: string;
};

const rowColumns = {
  id: guest.id,
  firstName: guest.firstName,
  lastName: guest.lastName,
  email: guest.email,
  phone: guest.phone,
  nationality: guest.nationality,
  company: guest.company,
  vip: guest.vip,
  createdAt: guest.createdAt,
};

/** `value` for a LIKE pattern, with its wildcards escaped, followed by `%`. */
const prefix = (value: string) => `${value.replace(/[\\%_]/g, char => `\\${char}`)}%`;
const lowerLike = (column: typeof guest.firstName | typeof guest.lastName, value: string) => sql`lower(${column}) like ${prefix(value)}`;

/**
 * Guests matching a search: a name (first or last name prefix, both orders for two words), an email
 * prefix, a phone prefix (the +977 form of a local number too), or a confirmation number of one of their
 * reservations at any property. No search lists the newest first.
 */
export function searchGuests(ctx: OrgContext, options: { q: string; limit: number; offset?: number }) {
  const search = parseGuestSearch(options.q);
  const match = search.kind === 'email'
    ? sql`${guest.email} like ${prefix(search.prefix)}`
    : search.kind === 'confirmation'
      ? sql`exists (select 1 from ${reservation} r where r.org_id = ${guest.orgId} and r.guest_id = ${guest.id} and r.confirmation_no like ${prefix(search.prefix)})`
      : search.kind === 'phone'
        ? or(...search.prefixes.map(p => sql`${guest.phone} like ${prefix(p)}`))
        : search.kind === 'name'
          ? search.parts.length === 1
            ? or(lowerLike(guest.firstName, search.parts[0]!), lowerLike(guest.lastName, search.parts[0]!))
            : or(
                and(lowerLike(guest.firstName, search.parts[0]!), lowerLike(guest.lastName, search.parts.at(-1)!)),
                and(lowerLike(guest.firstName, search.parts.at(-1)!), lowerLike(guest.lastName, search.parts[0]!)),
                sql`lower(${guest.firstName} || ' ' || ${guest.lastName}) like ${prefix(search.parts.join(' '))}`,
              )
          : undefined;

  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select(rowColumns)
      .from(guest)
      .where(and(eq(guest.orgId, ctx.orgId), match))
      .orderBy(...(search.kind === 'all'
        ? [desc(guest.createdAt), asc(guest.id)]
        : [asc(sql`lower(${guest.lastName})`), asc(sql`lower(${guest.firstName})`), asc(guest.id)]))
      .limit(options.limit + 1)
      .offset(options.offset ?? 0);
    return {
      rows: rows.slice(0, options.limit).map(row => ({ ...row, createdAt: row.createdAt.toISOString() })) satisfies GuestRow[],
      hasMore: rows.length > options.limit,
    };
  });
}

export type GuestDetail = GuestRow & {
  dob: string | null;
  address: GuestAddress;
  notes: string | null;
  marketingConsent: boolean;
  updatedAt: string;
  /** The document type is shown to everyone; the numbers are never part of this. */
  idDocType: string | null;
  /** Which PII is on file, so the page can say "on file" without the value. */
  piiOnFile: { idDocNumber: boolean; passportNo: boolean; visaNo: boolean };
  canSeePii: boolean;
};

export function getGuest(ctx: OrgContext, id: string): Promise<GuestDetail | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        ...rowColumns,
        dob: guest.dob,
        address: guest.address,
        notes: guest.notes,
        marketingConsent: guest.marketingConsent,
        updatedAt: guest.updatedAt,
        idDocType: guest.idDocType,
        hasIdDoc: sql<boolean>`${guest.idDocNumber} is not null`,
        hasPassport: sql<boolean>`${guest.passportNo} is not null`,
        hasVisa: sql<boolean>`${guest.visaNo} is not null`,
      })
      .from(guest)
      .where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, id)));
    if (!row) {
      return null;
    }
    const { hasIdDoc, hasPassport, hasVisa, ...rest } = row;
    return {
      ...rest,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      piiOnFile: { idDocNumber: hasIdDoc, passportNo: hasPassport, visaNo: hasVisa },
      canSeePii: can(ctx, 'guest.pii.read'),
    };
  });
}

/** The storage references of a guest's saved ID scans (none for another group's guest). Opening one is audited. */
export async function getGuestIdScanKeys(ctx: OrgContext, id: string): Promise<string[]> {
  const [row] = await withTenant(ctx, tx => tx.select({ keys: guest.idScanKeys }).from(guest).where(and(eq(guest.orgId, ctx.orgId), eq(guest.id, id))));
  return row?.keys ?? [];
}
