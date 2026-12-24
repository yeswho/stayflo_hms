import type { SQL, SQLWrapper } from 'drizzle-orm';
import type { AuditFilters, AuditRow, OrgDetail, OrgFilters, OrgRow, OrgStatus, Paged, UserDetail, UserFilters, UserRow } from './tenantModel';
import type { DbExecutor } from '@/server/db';
import type { PlatformContext } from '@/server/platform';
import { and, asc, count, desc, eq, gt, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { auditLog, jobRun, organization, orgMember, plan, property, propertyMember, reservation, room, subscription } from '@/models/Schema';
import { planUsage } from '@/server/planLimits';
import { withPlatform } from '@/server/platform';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { BILLING_TIME_ZONE } from './billingModel';
import { ADMIN_PAGE_SIZE } from './tenantModel';
import 'server-only';

// Reads for /admin/organizations, /admin/users and /admin/audit (ARCHITECTURE §8.4). They span every tenant,
// so they run through withPlatform() after requirePlatform() has checked the permission.

/** `%q%` for ILIKE, with the user's `%`, `_` and `\` matched literally. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, char => `\\${char}`)}%`;

/**
 * `"<timestamptz text>|<id>"` → its parts; anything else is ignored. The time is Postgres's own text, not a JS
 * Date: those stop at milliseconds, and rows a microsecond apart would be skipped between pages.
 */
function cursor(after: string | undefined): { at: string; id: string } | null {
  const split = after?.lastIndexOf('|') ?? -1;
  const at = split > 0 ? after!.slice(0, split) : '';
  const id = split > 0 ? after!.slice(split + 1) : '';
  return /^\d{4}-\d{2}-\d{2} [\d:.]+[+-]\d{2}(?::\d{2})?$/.test(at) && id ? { at, id } : null;
}

/** `(column, id)` before the cursor, newest first. */
const before = (column: SQLWrapper, id: SQLWrapper, at: { at: string; id: string }) =>
  sql`(${column}, ${id}) < (${at.at}::timestamptz, ${at.id})`;

const iso = (value: Date | string) => new Date(value).toISOString();

export async function listOrganizations(ctx: PlatformContext, filters: OrgFilters): Promise<Paged<OrgRow>> {
  const after = cursor(filters.after);
  return withPlatform(ctx, async (tx) => {
    const properties = tx.select({ orgId: property.orgId, n: count().as('properties') }).from(property).where(eq(property.isActive, true)).groupBy(property.orgId).as('p');
    const members = tx.select({ orgId: orgMember.orgId, n: count().as('members') }).from(orgMember).where(eq(orgMember.status, 'active')).groupBy(orgMember.orgId).as('m');
    const rows = await tx
      .select({
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        createdAt: organization.createdAt,
        cursorAt: sql<string>`${organization.createdAt}::text`,
        properties: properties.n,
        members: members.n,
      })
      .from(organization)
      .leftJoin(properties, eq(properties.orgId, organization.id))
      .leftJoin(members, eq(members.orgId, organization.id))
      .where(and(
        filters.q ? or(ilike(organization.name, like(filters.q)), ilike(organization.slug, like(filters.q)), ilike(organization.id, like(filters.q))) : undefined,
        filters.status ? eq(organization.status, filters.status) : undefined,
        after ? before(organization.createdAt, organization.id, after) : undefined,
      ))
      .orderBy(desc(organization.createdAt), desc(organization.id))
      .limit(ADMIN_PAGE_SIZE + 1);
    const page = rows.slice(0, ADMIN_PAGE_SIZE);
    const last = page.at(-1);
    return {
      rows: page.map(({ cursorAt: _, ...row }) => ({ ...row, createdAt: iso(row.createdAt), properties: Number(row.properties ?? 0), members: Number(row.members ?? 0) })),
      next: rows.length > ADMIN_PAGE_SIZE && last ? `${last.cursorAt}|${last.id}` : null,
    };
  });
}

/** Audit rows with the names a reader needs: the group, the property and the actor as the mirror knows them. */
async function auditRows(tx: DbExecutor, where: SQL | undefined, limit: number): Promise<(AuditRow & { cursorAt: string })[]> {
  const actor = alias(orgMember, 'actor');
  const rows = await tx
    .select({
      id: auditLog.id,
      at: auditLog.at,
      cursorAt: sql<string>`${auditLog.at}::text`,
      orgId: auditLog.orgId,
      orgName: organization.name,
      propertyName: property.name,
      actorUserId: auditLog.actorUserId,
      // A platform actor has no membership in the org: any membership's name will do
      actorName: sql<string | null>`coalesce(${actor.displayName}, (select display_name from org_member where user_id = ${auditLog.actorUserId} and display_name is not null limit 1))`,
      actorType: auditLog.actorType,
      impersonatorUserId: auditLog.impersonatorUserId,
      action: auditLog.action,
      outcome: auditLog.outcome,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      reason: auditLog.reason,
      before: auditLog.before,
      after: auditLog.after,
    })
    .from(auditLog)
    .leftJoin(organization, eq(organization.id, auditLog.orgId))
    .leftJoin(property, and(eq(property.orgId, auditLog.orgId), eq(property.id, auditLog.propertyId)))
    .leftJoin(actor, and(eq(actor.orgId, auditLog.orgId), eq(actor.userId, auditLog.actorUserId)))
    .where(where)
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(limit);
  return rows.map(row => ({ ...row, at: iso(row.at) }));
}

/** A group's own entries, and the platform's entries about it (suspend, reactivate, re-sync). */
const aboutOrg = (orgId: string) => or(
  eq(auditLog.orgId, orgId),
  and(isNull(auditLog.orgId), eq(auditLog.entityType, 'organization'), eq(auditLog.entityId, orgId)),
);

export async function organizationDetail(ctx: PlatformContext, orgId: string): Promise<OrgDetail | null> {
  return withPlatform(ctx, async (tx) => {
    const [org] = await tx.select().from(organization).where(eq(organization.id, orgId));
    if (!org) {
      return null;
    }
    const rooms = tx.select({ propertyId: room.propertyId, n: count().as('rooms') }).from(room).where(and(eq(room.orgId, orgId), eq(room.isActive, true))).groupBy(room.propertyId).as('r');
    const stays = tx.select({ propertyId: reservation.propertyId, n: count().as('stays') }).from(reservation).where(and(eq(reservation.orgId, orgId), eq(reservation.status, 'checked_in'))).groupBy(reservation.propertyId).as('s');
    const properties = await tx
      .select({ id: property.id, name: property.name, slug: property.slug, timezone: property.timezone, active: property.isActive, businessDate: property.currentBusinessDate, rooms: rooms.n, inHouse: stays.n })
      .from(property)
      .leftJoin(rooms, eq(rooms.propertyId, property.id))
      .leftJoin(stays, eq(stays.propertyId, property.id))
      .where(eq(property.orgId, orgId))
      .orderBy(desc(property.isActive), asc(property.name));
    const members = await tx
      .select({ userId: orgMember.userId, name: orgMember.displayName, email: orgMember.email, clerkRole: orgMember.clerkRole, status: orgMember.status })
      .from(orgMember)
      .where(eq(orgMember.orgId, orgId))
      .orderBy(asc(orgMember.status), asc(orgMember.displayName), asc(orgMember.userId));
    const grants = await tx
      .select({ userId: propertyMember.userId, propertyName: property.name, role: propertyMember.role })
      .from(propertyMember)
      .innerJoin(property, and(eq(property.orgId, propertyMember.orgId), eq(property.id, propertyMember.propertyId)))
      .where(eq(propertyMember.orgId, orgId))
      .orderBy(asc(property.name));
    const [sub] = await tx
      .select({ planCode: subscription.planCode, planName: plan.name, status: subscription.status, periodEnd: subscription.currentPeriodEnd })
      .from(subscription)
      .innerJoin(plan, eq(plan.code, subscription.planCode))
      .where(eq(subscription.orgId, orgId));
    const plans = await tx.select({ code: plan.code, name: plan.name, maxProperties: plan.maxProperties, maxRooms: plan.maxRooms }).from(plan).orderBy(asc(plan.sort), asc(plan.code));
    const usage = await planUsage(tx, orgId);
    const failedJobs = await tx
      .select({ key: jobRun.idempotencyKey, topic: jobRun.topic, status: jobRun.status, attempts: jobRun.attempts, error: jobRun.lastError, updatedAt: jobRun.updatedAt })
      .from(jobRun)
      .where(and(eq(jobRun.orgId, orgId), inArray(jobRun.status, ['failed', 'dead'])))
      .orderBy(desc(jobRun.updatedAt))
      .limit(10);
    const now = new Date();
    return {
      subscription: sub ? { planCode: sub.planCode, planName: sub.planName, status: sub.status, periodEnd: dateInTimeZone(sub.periodEnd, BILLING_TIME_ZONE) } : null,
      usage: { properties: usage.properties, rooms: usage.rooms },
      plans,
      today: dateInTimeZone(now, BILLING_TIME_ZONE),
      failedJobs: failedJobs.map(job => ({ ...job, status: job.status as 'failed' | 'dead', updatedAt: iso(job.updatedAt) })),
      id: org.id,
      name: org.name,
      slug: org.slug,
      status: org.status,
      createdAt: iso(org.createdAt),
      suspension: org.suspendedAt ? { at: iso(org.suspendedAt), reason: org.suspendedReason, by: org.suspendedBy } : null,
      properties: properties.map(row => ({ ...row, today: dateInTimeZone(now, row.timezone), rooms: Number(row.rooms ?? 0), inHouse: Number(row.inHouse ?? 0) })),
      members: members.map(member => ({
        ...member,
        roles: grants.filter(grant => grant.userId === member.userId).map(({ propertyName, role }) => ({ propertyName, role })),
      })),
      audit: (await auditRows(tx, aboutOrg(orgId), 20)).map(({ cursorAt: _, ...row }) => row),
    };
  });
}

/** People known to the Clerk mirror, one row per user with every group they belong to. */
export async function searchUsers(ctx: PlatformContext, filters: UserFilters): Promise<Paged<UserRow>> {
  return withPlatform(ctx, async (tx) => {
    const matches = tx
      .selectDistinct({ userId: orgMember.userId })
      .from(orgMember)
      .where(and(
        filters.q ? or(ilike(orgMember.displayName, like(filters.q)), ilike(orgMember.email, like(filters.q)), ilike(orgMember.userId, like(filters.q))) : undefined,
        filters.after ? gt(orgMember.userId, filters.after) : undefined,
      ))
      .orderBy(asc(orgMember.userId))
      .limit(ADMIN_PAGE_SIZE + 1);
    const ids = (await matches).map(row => row.userId);
    const page = ids.slice(0, ADMIN_PAGE_SIZE);
    return {
      rows: await usersById(tx, page),
      next: ids.length > ADMIN_PAGE_SIZE ? page.at(-1)! : null,
    };
  });
}

async function usersById(tx: DbExecutor, ids: string[]): Promise<UserRow[]> {
  if (ids.length === 0) {
    return [];
  }
  const memberships = await tx
    .select({
      userId: orgMember.userId,
      name: orgMember.displayName,
      email: orgMember.email,
      clerkRole: orgMember.clerkRole,
      memberStatus: orgMember.status,
      orgId: organization.id,
      orgName: organization.name,
      orgStatus: organization.status,
      updatedAt: orgMember.updatedAt,
    })
    .from(orgMember)
    .innerJoin(organization, eq(organization.id, orgMember.orgId))
    .where(inArray(orgMember.userId, ids))
    .orderBy(asc(orgMember.userId), desc(orgMember.updatedAt));
  return ids.map((userId) => {
    const own = memberships.filter(row => row.userId === userId);
    // The latest membership has the freshest name and email from Clerk
    const named = own.find(row => row.name) ?? own[0];
    return {
      userId,
      name: named?.name ?? null,
      email: own.find(row => row.email)?.email ?? null,
      orgs: own.map(row => ({ id: row.orgId, name: row.orgName, status: row.orgStatus as OrgStatus, clerkRole: row.clerkRole, memberStatus: row.memberStatus })),
    };
  });
}

export async function userDetail(ctx: PlatformContext, userId: string): Promise<UserDetail | null> {
  return withPlatform(ctx, async (tx) => {
    const [user] = await usersById(tx, [userId]);
    if (!user || user.orgs.length === 0) {
      return null;
    }
    const roles = await tx
      .select({ orgId: propertyMember.orgId, propertyName: property.name, propertySlug: property.slug, role: propertyMember.role })
      .from(propertyMember)
      .innerJoin(property, and(eq(property.orgId, propertyMember.orgId), eq(property.id, propertyMember.propertyId)))
      .where(eq(propertyMember.userId, userId))
      .orderBy(asc(property.name));
    return { ...user, roles, audit: (await auditRows(tx, eq(auditLog.actorUserId, userId), 20)).map(({ cursorAt: _, ...row }) => row) };
  });
}

export async function auditPage(ctx: PlatformContext, filters: AuditFilters): Promise<Paged<AuditRow>> {
  const after = cursor(filters.after);
  return withPlatform(ctx, async (tx) => {
    const rows = await auditRows(tx, and(
      filters.org ? aboutOrg(filters.org) : undefined,
      filters.actor ? eq(auditLog.actorUserId, filters.actor) : undefined,
      filters.action ? ilike(auditLog.action, `${filters.action.replace(/[\\%_]/g, char => `\\${char}`)}%`) : undefined,
      filters.outcome ? eq(auditLog.outcome, filters.outcome) : undefined,
      filters.actorType ? eq(auditLog.actorType, filters.actorType) : undefined,
      filters.from ? sql`${auditLog.at} >= ${filters.from}::date` : undefined,
      filters.to ? sql`${auditLog.at} < ${filters.to}::date + 1` : undefined,
      after ? before(auditLog.at, auditLog.id, after) : undefined,
    ), ADMIN_PAGE_SIZE + 1);
    const page = rows.slice(0, ADMIN_PAGE_SIZE);
    const last = page.at(-1);
    return { rows: page.map(({ cursorAt: _, ...row }) => row), next: rows.length > ADMIN_PAGE_SIZE && last ? `${last.cursorAt}|${last.id}` : null };
  });
}

/** Group names for the audit filter's organization picker (and the label of the chosen one). */
export async function orgNames(ctx: PlatformContext, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) {
    return new Map();
  }
  return withPlatform(ctx, async tx => new Map((await tx.select({ id: organization.id, name: organization.name }).from(organization).where(inArray(organization.id, ids))).map(row => [row.id, row.name])));
}
