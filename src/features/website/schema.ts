// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { property } from '../tenancy/schema';

// The direct booking website (Phase 2, P10; ARCHITECTURE §7.6). Unit 10.1: one site per property, its content
// (a draft and the published copy, both JSON at the content model's current version, content.ts) and its
// photographs. Unit 10.2: the site's own address (`slug`, its subdomain) and the public pages. Unit 10.4: the
// hotel's own domain.

export const websiteTemplateEnum = pgEnum('website_template', ['classic', 'horizon', 'courtyard']);

export const website = pgTable(
  'website',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    /** The draft: what the editor saves and the preview shows. */
    template: websiteTemplateEnum('template').notNull().default('classic'),
    /**
     * The site's address, `{slug}.<SITE_DOMAIN>`. Unique across every tenant (a hostname is global), unlike the
     * property slug, which is unique only within its group. Chosen in the editor; needed to publish.
     */
    slug: text('slug'),
    content: jsonb('content').$type<Record<string, unknown>>().notNull(),
    /** Whether the public site is on. Turning it off keeps the published copy for the next publish. */
    published: boolean('published').notNull().default(false),
    /** Guests may book on the site and pay at the hotel (Unit 10.3); otherwise only an online payment books. */
    payAtHotel: boolean('pay_at_hotel').notNull().default(false),
    /** What the public site shows: the draft as it was at the last publish. */
    publishedTemplate: websiteTemplateEnum('published_template'),
    publishedContent: jsonb('published_content').$type<Record<string, unknown>>(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedBy: text('published_by'),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('website_property_unique').on(t.propertyId),
    unique('website_slug_unique').on(t.slug),
    check('website_slug_format', sql`${t.slug} ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$' and ${t.slug} !~ '--'`),
    // A published copy is whole: its template, content and when it was made go together
    check('website_published_copy', sql`(${t.publishedContent} is null) = (${t.publishedTemplate} is null) and (${t.publishedContent} is null) = (${t.publishedAt} is null)`),
    check('website_published_needs_copy', sql`not ${t.published} or ${t.publishedContent} is not null`),
    check('website_published_needs_slug', sql`not ${t.published} or ${t.slug} is not null`),
  ],
);

/**
 * A photograph for the site, stored as two WebP copies made on upload (metadata stripped): `large` for heroes
 * and full-width frames, `small` for cards and thumbnails. The original upload is deleted once resized.
 */
export const websiteMedia = pgTable(
  'website_media',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    largeKey: text('large_key').notNull(),
    smallKey: text('small_key').notNull(),
    /** The large copy's size in pixels; the small one keeps its ratio. */
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    smallWidth: integer('small_width').notNull(),
    smallHeight: integer('small_height').notNull(),
    bytes: integer('bytes').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    index('website_media_property_idx').on(t.propertyId, t.createdAt),
    check('website_media_size', sql`${t.width} between 1 and 4000 and ${t.height} between 1 and 4000 and ${t.smallWidth} between 1 and ${t.width} and ${t.smallHeight} between 1 and ${t.height} and ${t.bytes} > 0`),
  ],
);

export const websiteDomainStatusEnum = pgEnum('website_domain_status', ['pending', 'active', 'failed']);
export const websiteDomainFailureEnum = pgEnum('website_domain_failure', ['ownership_not_found', 'dns_not_pointing', 'taken', 'rejected']);

/** A DNS record the hotel must set, as the editor shows it. */
export type DomainRecord = { type: 'A' | 'CNAME' | 'TXT'; name: string; value: string };

/**
 * The hotel's own domain for its site (Unit 10.4, ARCHITECTURE §7.6, ADR-033), one per property. `pending` until
 * the hotel proves it holds the name (our TXT record with `token`) and the hosting provider serves it with a
 * certificate; then `active`, and guests are sent there. Checks run as a chain of delayed jobs (`check_seq`
 * names the live chain, so a "check now" retires the old one) until `check_deadline`, then `failed` with a
 * reason. Two groups may claim one name while pending; only one can be active (the partial unique index).
 */
export const websiteDomain = pgTable(
  'website_domain',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    /** Lowercase ASCII (`xn--` for international names), no port, no trailing dot. */
    hostname: text('hostname').notNull(),
    status: websiteDomainStatusEnum('status').notNull().default('pending'),
    failureReason: websiteDomainFailureEnum('failure_reason'),
    /** The value of the ownership record, `_stayflo.<hostname>` TXT `stayflo-verify=<token>`. */
    token: text('token').notNull(),
    /** What the last check found: our TXT record, and the hosting provider serving the name. Null before it. */
    ownershipOk: boolean('ownership_ok'),
    routingOk: boolean('routing_ok'),
    /** The records the hosting provider asked for at the last check (null before it: the editor shows the defaults). */
    providerRecords: jsonb('provider_records').$type<DomainRecord[]>(),
    /** Set once this claim added the name to the hosting project; the release job keeps a name another claim added. */
    providerAdded: boolean('provider_added').notNull().default(false),
    checkSeq: integer('check_seq').notNull().default(1),
    /** Checks made in the current chain; spaces the next one out. */
    checks: integer('checks').notNull().default(0),
    checkDeadline: timestamp('check_deadline', { withTimezone: true }).notNull(),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('website_domain_property_unique').on(t.propertyId),
    // A name serves one site: unique across every tenant once active (pending claims may overlap)
    uniqueIndex('website_domain_active_unique').on(t.hostname).where(sql`${t.status} = 'active'`),
    index('website_domain_hostname_idx').on(t.hostname),
    check('website_domain_hostname_format', sql`${t.hostname} ~ '^[a-z0-9.-]{4,253}$' and ${t.hostname} like '%.%'`),
    check('website_domain_failed_reason', sql`(${t.status} = 'failed') = (${t.failureReason} is not null)`),
    check('website_domain_active_verified', sql`${t.status} <> 'active' or ${t.verifiedAt} is not null`),
  ],
);
