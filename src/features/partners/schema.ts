// Partner portal tables (Unit 12.2, ARCHITECTURE §7.11, ADR-038). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
//
// A partner is a travel agency or a company with a city ledger account. Its people sign in with Clerk but
// never join the hotel group's organization: `partner_member` links a Clerk user to one company account,
// and the portal finds the tenant from that row (through a SECURITY DEFINER lookup on the signed-in user)
// and the URL. `rate_plan_account` says which negotiated plans an account may book.
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companyAccount } from '../city-ledger/schema';
import { ratePlan } from '../rates/schema';
import { property } from '../tenancy/schema';

/** `invited`: waiting for someone to sign in with the address; `revoked`: no longer let in. */
export const partnerMemberStatusEnum = pgEnum('partner_member_status', ['invited', 'active', 'revoked']);

/**
 * One person's access to one company account's portal. Invited by address; claimed when a Clerk user with
 * that verified address opens the portal (`user_id` set, `active`). Revoked, never deleted.
 */
export const partnerMember = pgTable(
  'partner_member',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    companyAccountId: uuid('company_account_id').notNull(),
    /** Lowercase. */
    email: text('email').notNull(),
    name: text('name').notNull(),
    userId: text('user_id'),
    status: partnerMemberStatusEnum('status').default('invited').notNull(),
    invitedBy: text('invited_by').notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'partner_member_account_fk', columns: [t.orgId, t.propertyId, t.companyAccountId], foreignColumns: [companyAccount.orgId, companyAccount.propertyId, companyAccount.id] }),
    unique('partner_member_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('partner_member_account_email_unique').on(t.companyAccountId, t.email),
    index('partner_member_user_idx').on(t.userId).where(sql`${t.userId} is not null`),
    index('partner_member_email_idx').on(t.email).where(sql`${t.status} = 'invited'`),
    check('partner_member_email', sql`${t.email} = lower(${t.email}) and ${t.email} ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'`),
    check('partner_member_name', sql`length(trim(${t.name})) between 1 and 120`),
    check('partner_member_claimed', sql`(${t.status} = 'invited') = (${t.userId} is null) or ${t.status} = 'revoked'`),
    check('partner_member_revoked', sql`(${t.status} = 'revoked') = (${t.revokedAt} is not null)`),
  ],
);

/** A negotiated rate plan an account may book (Unit 12.2). A private plan is sold only to these accounts. */
export const ratePlanAccount = pgTable(
  'rate_plan_account',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    ratePlanId: uuid('rate_plan_id').notNull(),
    companyAccountId: uuid('company_account_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    primaryKey({ columns: [t.ratePlanId, t.companyAccountId] }),
    foreignKey({ name: 'rate_plan_account_plan_fk', columns: [t.orgId, t.propertyId, t.ratePlanId], foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id] }),
    foreignKey({ name: 'rate_plan_account_account_fk', columns: [t.orgId, t.propertyId, t.companyAccountId], foreignColumns: [companyAccount.orgId, companyAccount.propertyId, companyAccount.id] }),
    index('rate_plan_account_account_idx').on(t.companyAccountId),
  ],
);
