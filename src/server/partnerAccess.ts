import type { DbExecutor } from './tx';
import { sql } from 'drizzle-orm';

// The partner portal's tenant lookups (ADR-038), driver-agnostic so integration tests run them on PGlite.
// Both run as `stayflo_app` with no tenant and reach partner_member only through SECURITY DEFINER functions.

/** One portal a signed-in partner may open: a company account at a property of a hotel group. */
export type PartnerMembership = {
  memberId: string;
  orgId: string;
  propertyId: string;
  companyAccountId: string;
  accountName: string;
  accountKind: 'company' | 'ota' | 'agency';
  propertyName: string;
};

type Row = { member_id: string; org_id: string; property_id: string; company_account_id: string; account_name: string; account_kind: PartnerMembership['accountKind']; property_name: string };

// node-postgres and PGlite both return `{ rows }`
const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** The user's active memberships, by hotel then account name. */
export async function membershipsIn(tx: DbExecutor, userId: string): Promise<PartnerMembership[]> {
  const result = await tx.execute(sql`select * from stayflo_partner_memberships(${userId})`);
  return rowsOf<Row>(result).map(row => ({
    memberId: row.member_id,
    orgId: row.org_id,
    propertyId: row.property_id,
    companyAccountId: row.company_account_id,
    accountName: row.account_name,
    accountKind: row.account_kind,
    propertyName: row.property_name,
  }));
}

/** Claims the invitations sent to these verified addresses for the user; how many it claimed. */
export async function claimInvitesIn(tx: DbExecutor, userId: string, verifiedEmails: string[]): Promise<number> {
  if (verifiedEmails.length === 0) {
    return 0;
  }
  const list = sql.join(verifiedEmails.map(email => sql`${email.toLowerCase()}`), sql`, `);
  const result = await tx.execute(sql`select stayflo_partner_claim(${userId}, array[${list}]::text[]) as claimed`);
  return Number(rowsOf<{ claimed: number }>(result)[0]?.claimed ?? 0);
}
