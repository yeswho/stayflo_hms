import type { InvitePartnerData, RevokePartnerData, SetAccountPlansData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray } from 'drizzle-orm';
import { lockCompanyAccount } from '@/features/city-ledger';
import { ratePlan } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { partnerMember, ratePlanAccount } from '../schema';
import 'server-only';

// Who may open a company account's partner portal, and which plans it books there (Unit 12.2, FR-24.2).
// Staff with `city_ledger.manage` do both from the account's page.

type Audit = (entry: AuditEntry) => Promise<void>;

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason] } });

/** The account, locked, if it may have a portal: active, and a company or agency (an OTA books through its channel). */
async function portalAccount(ctx: TenantContext, tx: DbExecutor, id: string) {
  const account = await lockCompanyAccount(tx, ctx, id);
  if (account.kind === 'ota') {
    throw field('companyAccountId', 'ota', 'An OTA books through its channel, not the partner portal.', 'CONFLICT');
  }
  if (!account.isActive) {
    throw field('companyAccountId', 'inactive', 'This company account is switched off.', 'CONFLICT');
  }
  return account;
}

/**
 * Invites someone to the account's portal and emails them the link. Someone whose access ended can be
 * invited again (a fresh invitation: whoever signs in with the address claims it).
 */
export async function invitePartner(ctx: TenantContext, tx: DbExecutor, input: InvitePartnerData, audit: Audit, deps: { portalUrl: string }) {
  const account = await portalAccount(ctx, tx, input.companyAccountId);
  const [existing] = await tx
    .select({ id: partnerMember.id, status: partnerMember.status })
    .from(partnerMember)
    .where(and(eq(partnerMember.orgId, ctx.orgId), eq(partnerMember.companyAccountId, account.id), eq(partnerMember.email, input.email)))
    .for('update');
  if (existing && existing.status !== 'revoked') {
    throw field('email', existing.status, existing.status === 'active' ? 'This person already uses the portal.' : 'This person is already invited.', 'CONFLICT');
  }
  let memberId: string;
  if (existing) {
    await tx
      .update(partnerMember)
      .set({ name: input.name, status: 'invited', userId: null, claimedAt: null, revokedAt: null, invitedBy: ctx.userId })
      .where(eq(partnerMember.id, existing.id));
    memberId = existing.id;
  } else {
    const [created] = await tx
      .insert(partnerMember)
      .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, companyAccountId: account.id, email: input.email, name: input.name, invitedBy: ctx.userId })
      .returning({ id: partnerMember.id });
    memberId = created!.id;
  }
  await emit(tx, 'partner.invited', { propertyId: ctx.propertyId, memberId, portalUrl: deps.portalUrl }, { dedupeKey: `${memberId}:${ctx.requestId}` });
  await audit({ action: 'partner.invite', entityType: 'company_account', entityId: account.id, after: { memberId, email: input.email, name: input.name, again: Boolean(existing) } });
  return { memberId };
}

/** Ends someone's access to the portal at once: their next call is refused. */
export async function revokePartner(ctx: TenantContext, tx: DbExecutor, input: RevokePartnerData, audit: Audit) {
  const [member] = await tx
    .select({ id: partnerMember.id, status: partnerMember.status, email: partnerMember.email, companyAccountId: partnerMember.companyAccountId })
    .from(partnerMember)
    .where(and(eq(partnerMember.orgId, ctx.orgId), eq(partnerMember.propertyId, ctx.propertyId), eq(partnerMember.id, input.memberId)))
    .for('update');
  if (!member) {
    throw field('memberId', 'not_found', 'There is no such portal user at this property.', 'NOT_FOUND');
  }
  if (member.status === 'revoked') {
    throw field('memberId', 'revoked', 'This person\'s access has already ended.', 'CONFLICT');
  }
  await tx.update(partnerMember).set({ status: 'revoked', revokedAt: new Date() }).where(eq(partnerMember.id, member.id));
  await audit({ action: 'partner.revoke', entityType: 'company_account', entityId: member.companyAccountId, before: { memberId: member.id, status: member.status }, after: { memberId: member.id, email: member.email, status: 'revoked' } });
  return { memberId: member.id };
}

/**
 * Sets the plans the account books in its portal, replacing the list before. Each must be an active plan of
 * this property; a private one is then sold to this account (and the others linked to it) only.
 */
export async function setAccountPlans(ctx: TenantContext, tx: DbExecutor, input: SetAccountPlansData, audit: Audit) {
  const account = await portalAccount(ctx, tx, input.companyAccountId);
  if (input.ratePlanIds.length > 0) {
    const found = await tx
      .select({ id: ratePlan.id, isActive: ratePlan.isActive })
      .from(ratePlan)
      .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), inArray(ratePlan.id, input.ratePlanIds)));
    if (found.length !== input.ratePlanIds.length || found.some(plan => !plan.isActive)) {
      throw field('ratePlanIds', 'unavailable', 'Choose active rate plans of this property.');
    }
  }
  const before = await tx
    .select({ id: ratePlanAccount.ratePlanId })
    .from(ratePlanAccount)
    .where(and(eq(ratePlanAccount.orgId, ctx.orgId), eq(ratePlanAccount.companyAccountId, account.id)));
  await tx.delete(ratePlanAccount).where(and(eq(ratePlanAccount.orgId, ctx.orgId), eq(ratePlanAccount.companyAccountId, account.id)));
  if (input.ratePlanIds.length > 0) {
    await tx.insert(ratePlanAccount).values(input.ratePlanIds.map(ratePlanId => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, ratePlanId, companyAccountId: account.id, createdBy: ctx.userId })));
  }
  await audit({ action: 'partner.rate_plans', entityType: 'company_account', entityId: account.id, before: { ratePlanIds: before.map(row => row.id).sort() }, after: { ratePlanIds: [...input.ratePlanIds].sort() } });
  return { count: input.ratePlanIds.length };
}
