// Server-kernel tables (ARCHITECTURE §6.3). Imported by drizzle-kit through src/models/Schema.ts,
// so only relative or package imports here and no 'server-only'.
import { sql } from 'drizzle-orm';
import { foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { organization, property } from '../features/tenancy/schema';

// `guest`: a hotel guest acting through a room QR code, with `actor_user_id = guest:<reservation id>` (ADR-026)
export const auditActorTypeEnum = pgEnum('audit_actor_type', ['user', 'system', 'support', 'guest']);

/**
 * Append-only record of every mutation and every denied attempt. A trigger rejects UPDATE and DELETE,
 * and `stayflo_app` only has SELECT and INSERT. `org_id` is null for platform-level events.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: text('org_id').references(() => organization.id),
    propertyId: uuid('property_id'),
    actorUserId: text('actor_user_id'), // null for system actors
    actorType: auditActorTypeEnum('actor_type').notNull(),
    impersonatorUserId: text('impersonator_user_id'), // Clerk `act.sub` while support impersonates
    action: text('action').notNull(), // e.g. property.rename, or the permission of a denied attempt
    outcome: text('outcome').default('succeeded').notNull(), // succeeded | denied
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    reason: text('reason'),
    requestId: text('request_id'),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    index('audit_log_entity_idx').on(t.orgId, t.entityType, t.entityId),
    index('audit_log_at_idx').on(t.orgId, t.at.desc()),
  ],
);

/** Stored result of an idempotent action, so a double submit or network retry replays it. Purged after 7 days. */
export const idempotencyKey = pgTable(
  'idempotency_key',
  {
    orgId: text('org_id').notNull().references(() => organization.id),
    key: uuid('key').notNull(),
    userId: text('user_id').notNull(),
    action: text('action').notNull(),
    response: jsonb('response').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).default(sql`now()`).notNull(),
  },
  t => [
    primaryKey({ columns: [t.orgId, t.key] }),
    index('idempotency_key_created_at_idx').on(t.createdAt),
  ],
);

/**
 * Transactional outbox (ADR-017). `emit()` inserts a row in the business transaction; the worker's relay
 * moves it to BullMQ with `jobId = id` and sets `dispatched_at`. `org_id` defaults to the transaction's
 * tenant (`app.org_id`) and is null for platform events such as `system.ping`.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: text('org_id').default(sql`nullif(current_setting('app.org_id', true), '')`),
    topic: text('topic').notNull(),
    payload: jsonb('payload').notNull(),
    /** Optional business key: a second emit with the same topic and key is dropped. */
    dedupeKey: text('dedupe_key'),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    /** Failed relay attempts (Redis unreachable); each one pushes `available_at` back. */
    attempts: integer('attempts').default(0).notNull(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    index('outbox_pending_idx').on(t.availableAt).where(sql`${t.dispatchedAt} is null`),
    // Per org: one tenant's key can't block another's event. coalesce() makes platform events (null org) dedupe too.
    uniqueIndex('outbox_dedupe_unique').on(sql`coalesce(${t.orgId}, '')`, t.topic, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
  ],
);

export const jobRunStatusEnum = pgEnum('job_run_status', ['running', 'succeeded', 'failed', 'dead']);

/**
 * One row per job execution key (the outbox id for relayed jobs). A succeeded row makes redelivery a no-op;
 * `dead` rows feed the super-admin dead-letter view (Unit 7.3).
 */
export const jobRun = pgTable(
  'job_run',
  {
    idempotencyKey: text('idempotency_key').primaryKey(),
    orgId: text('org_id'),
    topic: text('topic').notNull(),
    payload: jsonb('payload').notNull(),
    status: jobRunStatusEnum('status').default('running').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    lastError: text('last_error'),
    result: jsonb('result'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  t => [
    index('job_run_dead_idx').on(t.updatedAt).where(sql`${t.status} = 'dead'`),
  ],
);
