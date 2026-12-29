import * as z from 'zod';

// Types and inputs for /admin/organizations, /admin/users and /admin/audit (ARCHITECTURE §8.4). Pure: shared
// by the queries, the actions and the client components.

export const ORG_STATUSES = ['active', 'suspended', 'deleted'] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];

export const AUDIT_OUTCOMES = ['succeeded', 'denied'] as const;
export const AUDIT_ACTOR_TYPES = ['user', 'system', 'support', 'guest', 'partner'] as const;

/** Rows per page on the admin lists. */
export const ADMIN_PAGE_SIZE = 50;

const text = (max: number) => z.string().trim().max(max);

export const OrgIdInput = z.object({ id: z.string().regex(/^org_[\w-]{1,60}$/) });

export const SuspendOrgInput = OrgIdInput.extend({
  /** Why, for the audit log and the next person who reads it: not shown to the hotel. */
  reason: text(500).min(3),
});

export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'cancelled'] as const;

// A real calendar day: Date.parse rolls 2099-02-30 over to March, so round-trip it instead
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'invalid date');

/**
 * A superadmin sets a group's plan, billing status and period end (FR-16.2, FR-17.2). The period end is a
 * Nepal calendar date (AD), the last day of the trial or paid period.
 */
export const ChangeSubscriptionInput = OrgIdInput.extend({
  planCode: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/),
  status: z.enum(SUBSCRIPTION_STATUSES),
  periodEnd: isoDate,
});

/** Days added to a trial, from its current end (or from today, if it has already ended). */
export const TRIAL_EXTENSION_MAX_DAYS = 90;
export const ExtendTrialInput = OrgIdInput.extend({
  days: z.coerce.number().int().min(1).max(TRIAL_EXTENSION_MAX_DAYS),
});

/** How long the sign-in link stays valid, and how long the session it opens may last (ADR-020). */
export const IMPERSONATION_LINK_SECONDS = 10 * 60;
export const IMPERSONATION_SESSION_SECONDS = 60 * 60;

/** Support signs in as one member of one group; the reason is audited, not shown to the hotel (FR-17.4). */
export const ImpersonateInput = OrgIdInput.extend({
  userId: z.string().regex(/^user_[\w-]{1,60}$/),
  reason: text(500).min(10),
});

/** One query-string value: the first when repeated, trimmed; undefined when absent or empty. */
function one(value: string | string[] | undefined, max = 100): string | undefined {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim().slice(0, max);
  return raw || undefined;
}

const pick = <T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined =>
  (allowed as readonly string[]).includes(value ?? '') ? value as T : undefined;

type Params = Record<string, string | string[] | undefined>;

export type OrgFilters = { q?: string; status?: OrgStatus; after?: string };
export function parseOrgFilters(params: Params): OrgFilters {
  return { q: one(params.q), status: pick(one(params.status), ORG_STATUSES), after: one(params.after, 200) };
}

export type UserFilters = { q?: string; after?: string };
export function parseUserFilters(params: Params): UserFilters {
  return { q: one(params.q), after: one(params.after, 200) };
}

export type AuditFilters = {
  org?: string;
  actor?: string;
  /** An action or its prefix: `guest.` matches every guest action. */
  action?: string;
  outcome?: (typeof AUDIT_OUTCOMES)[number];
  actorType?: (typeof AUDIT_ACTOR_TYPES)[number];
  /** `YYYY-MM-DD`, UTC days, inclusive. */
  from?: string;
  to?: string;
  after?: string;
};
const day = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined);
export function parseAuditFilters(params: Params): AuditFilters {
  return {
    org: one(params.org),
    actor: one(params.actor),
    action: one(params.action),
    outcome: pick(one(params.outcome), AUDIT_OUTCOMES),
    actorType: pick(one(params.actorType), AUDIT_ACTOR_TYPES),
    from: day(one(params.from)),
    to: day(one(params.to)),
    after: one(params.after, 200),
  };
}

/** A query string for these filters with `after` replaced (null drops it), for paging and filter links. */
export function filterHref(path: string, filters: Record<string, string | undefined>, after: string | null): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, after: after ?? undefined })) {
    if (value) {
      params.set(key, value);
    }
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export type OrgRow = {
  id: string;
  name: string;
  slug: string | null;
  status: OrgStatus;
  properties: number;
  members: number;
  createdAt: string;
};

export type AuditRow = {
  id: string;
  at: string;
  orgId: string | null;
  orgName: string | null;
  propertyName: string | null;
  actorUserId: string | null;
  actorName: string | null;
  actorType: string;
  impersonatorUserId: string | null;
  action: string;
  outcome: string;
  entityType: string | null;
  entityId: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
};

export type OrgDetail = {
  id: string;
  name: string;
  slug: string | null;
  status: OrgStatus;
  createdAt: string;
  suspension: { at: string; reason: string | null; by: string | null } | null;
  properties: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    active: boolean;
    businessDate: string;
    /** The calendar date at the property now. */
    today: string;
    rooms: number;
    inHouse: number;
  }[];
  members: {
    userId: string;
    name: string | null;
    email: string | null;
    clerkRole: string;
    status: 'active' | 'removed';
    roles: { propertyName: string; role: string }[];
  }[];
  audit: AuditRow[];
  /** Null only for a group created before plans existed and not yet backfilled. */
  subscription: {
    planCode: string;
    planName: string;
    status: (typeof SUBSCRIPTION_STATUSES)[number];
    /** Nepal calendar date (AD), the last day of the trial or period. */
    periodEnd: string;
  } | null;
  usage: { properties: { used: number; max: number | null }; rooms: { used: number; max: number | null } };
  /** The plan catalogue, for the plan picker and the over-limit warning. */
  plans: { code: string; name: string; maxProperties: number | null; maxRooms: number | null }[];
  /** Today in Nepal time, the calendar billing dates are in. */
  today: string;
  /** The group's latest failed and dead jobs ("recent errors", FR-17.1). */
  failedJobs: { key: string; topic: string; status: 'failed' | 'dead'; attempts: number; error: string | null; updatedAt: string }[];
};

export type UserRow = {
  userId: string;
  name: string | null;
  email: string | null;
  orgs: { id: string; name: string; status: OrgStatus; clerkRole: string; memberStatus: 'active' | 'removed' }[];
};

export type UserDetail = UserRow & {
  roles: { orgId: string; propertyName: string; propertySlug: string; role: string }[];
  audit: AuditRow[];
};

export type Paged<T> = { rows: T[]; next: string | null };
