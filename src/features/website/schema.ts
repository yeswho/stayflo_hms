// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { property } from '../tenancy/schema';

// The direct booking website (Phase 2, P10; ARCHITECTURE §7.6). Unit 10.1: one site per property, its content
// (a draft and the published copy, both JSON at the content model's current version, content.ts) and its
// photographs. Unit 10.2: the site's own address (`slug`, its subdomain) and the public pages.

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
