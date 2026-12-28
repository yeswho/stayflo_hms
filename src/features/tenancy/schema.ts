// Tenancy tables (ARCHITECTURE §6.3). Imported by drizzle-kit through src/models/Schema.ts,
// so only relative or package imports here.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { PROPERTY_ROLES } from '../../server/rbac';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

/** `active` and `suspended` are ours (super-admin). `deleted` mirrors a Clerk deletion and is terminal. */
export const organizationStatusEnum = pgEnum('organization_status', ['active', 'suspended', 'deleted']);

/** `removed` mirrors a Clerk membership deletion and is terminal for that membership id. */
export const orgMemberStatusEnum = pgEnum('org_member_status', ['active', 'removed']);

export const propertyRoleEnum = pgEnum('property_role', PROPERTY_ROLES);

export const fiscalCalendarEnum = pgEnum('fiscal_calendar', ['nepal', 'gregorian', 'april']);

/** Mirror of a Clerk organization (one hotel group = one tenant), kept in sync by /api/webhooks/clerk. */
export const organization = pgTable('organization', {
  id: text('id').primaryKey(), // Clerk org id (org_…)
  name: text('name').notNull(),
  slug: text('slug').unique(), // Clerk slug; Phase-2 subdomain
  status: organizationStatusEnum('status').default('active').notNull(),
  branding: jsonb('branding').$type<OrganizationBranding>().default({}).notNull(),
  // Clerk's own updated_at in ms, used to drop stale or replayed webhook deliveries
  clerkUpdatedAt: bigint('clerk_updated_at', { mode: 'number' }).notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  /** Set by a platform superadmin (/admin/organizations): a suspended group can sign in and read, not write. */
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  suspendedReason: text('suspended_reason'),
  suspendedBy: text('suspended_by'),
  ...timestamps,
});

export type OrganizationBranding = {
  logoKey?: string;
  primaryColor?: string;
  invoiceFooter?: string;
};

/** Mirror of a Clerk organization membership. */
export const orgMember = pgTable(
  'org_member',
  {
    orgId: text('org_id').notNull().references(() => organization.id),
    userId: text('user_id').notNull(), // Clerk user id (user_…)
    clerkMembershipId: text('clerk_membership_id').notNull(),
    clerkRole: text('clerk_role').notNull(), // org:admin | org:member
    displayName: text('display_name'),
    email: text('email'),
    status: orgMemberStatusEnum('status').default('active').notNull(),
    clerkCreatedAt: bigint('clerk_created_at', { mode: 'number' }).notNull(),
    clerkUpdatedAt: bigint('clerk_updated_at', { mode: 'number' }).notNull(),
    ...timestamps,
  },
  t => [
    primaryKey({ columns: [t.orgId, t.userId] }),
    index('org_member_user_id_idx').on(t.userId),
  ],
);

/** One hotel. Every property-scoped table references `(org_id, property_id)` → `property(org_id, id)`. */
export const property = pgTable(
  'property',
  {
    orgId: text('org_id').notNull().references(() => organization.id),
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    // The column defaults are one consistent Nepal property, for rows written outside the app (fixtures).
    // The app always sends all four, from the market of the chosen country (Unit 8.1).
    country: char('country', { length: 2 }).default('NP').notNull(), // ISO 3166-1 alpha-2, fixed after creation
    timezone: text('timezone').default('Asia/Kathmandu').notNull(), // IANA
    currency: char('currency', { length: 3 }).default('NPR').notNull(),
    currentBusinessDate: date('current_business_date').notNull(), // AD, property-local; advanced only by night audit
    fiscalCalendar: fiscalCalendarEnum('fiscal_calendar').default('nepal').notNull(),
    nightAuditTime: time('night_audit_time'), // null = manual night audit only
    checkinTime: time('checkin_time').default('14:00').notNull(),
    checkoutTime: time('checkout_time').default('12:00').notNull(),
    /** The market's tax registration: PAN (NP), GSTIN (IN) or a tax ID; stored normalized. */
    taxId: text('tax_id'),
    address: jsonb('address').$type<PropertyAddress>().default({}).notNull(),
    settings: jsonb('settings').$type<Record<string, unknown>>().default({}).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    /** Set when the setup wizard's last step (taxes review) is confirmed (Unit 7.2); null while it is open. */
    onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
    createdBy: text('created_by'),
    ...timestamps,
  },
  t => [
    unique('property_org_id_id_unique').on(t.orgId, t.id), // composite FK target
    unique('property_org_id_slug_unique').on(t.orgId, t.slug),
    check('property_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('property_currency_format', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('property_country_format', sql`${t.country} ~ '^[A-Z]{2}$'`),
  ],
);

export type PropertyAddress = {
  line1?: string;
  line2?: string;
  city?: string;
  district?: string;
  province?: string;
  postalCode?: string;
  country?: string; // ISO 3166-1 alpha-2
};

/**
 * A user's role on one property (ARCHITECTURE §5.3). One role per user per property. Org admins need no row.
 * Rows are deleted when the Clerk membership is removed, so a re-invited user starts without access.
 */
export const propertyMember = pgTable(
  'property_member',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    userId: text('user_id').notNull(),
    role: propertyRoleEnum('role').notNull(),
    grantedBy: text('granted_by').notNull(),
    ...timestamps,
  },
  t => [
    primaryKey({ columns: [t.propertyId, t.userId] }),
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ columns: [t.orgId, t.userId], foreignColumns: [orgMember.orgId, orgMember.userId] }),
    index('property_member_org_user_idx').on(t.orgId, t.userId),
  ],
);

export const businessDayStatusEnum = pgEnum('business_day_status', ['open', 'auditing', 'closed']);

/**
 * One row per hotel business date (ARCHITECTURE §6.3). Property creation opens the first day; night audit
 * (Unit 4.10) moves it to auditing, closes it and opens the next. At most one open or auditing day per property.
 */
export const businessDay = pgTable(
  'business_day',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    businessDate: date('business_date').notNull(), // AD, property-local
    status: businessDayStatusEnum('status').default('open').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: text('closed_by'),
  },
  t => [
    primaryKey({ columns: [t.propertyId, t.businessDate] }),
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    uniqueIndex('business_day_one_open_per_property').on(t.propertyId).where(sql`${t.status} in ('open', 'auditing')`),
  ],
);
