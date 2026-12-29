// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, foreignKey, index, jsonb, pgEnum, pgTable, smallint, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { folio, payment } from '../folio/schema';
import { property } from '../tenancy/schema';

// Online payment gateways (FR-11.2, FR-11.5, ADR-012; Unit 4.5). Gateway settings and the encrypted
// credentials are configuration (mutable); `payment_intent` is the gateway's state machine. Only a
// verified success becomes a ledger `payment` (features/folio), which stays append-only.

/**
 * `fake`: a test gateway for development and end-to-end tests (Unit 10.3), refused unless PAYMENTS_FAKE=1.
 * `stripe` and `razorpay` (Unit 12.4): the hotel's own accounts, for currencies other than NPR.
 */
export const paymentProviderEnum = pgEnum('payment_provider', ['khalti', 'fonepay', 'fake', 'stripe', 'razorpay']);
export const paymentIntentStatusEnum = pgEnum('payment_intent_status', ['created', 'pending', 'succeeded', 'failed', 'expired', 'refunded']);

/** A gateway switched on for a property, and whether it talks to the provider's sandbox. */
export const paymentGateway = pgTable(
  'payment_gateway',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    provider: paymentProviderEnum('provider').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    testMode: boolean('test_mode').notNull().default(true),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('payment_gateway_property_unique').on(t.propertyId, t.provider),
  ],
);

/**
 * A credential of one property, encrypted with AES-256-GCM under `ENCRYPTION_KEY` (version `key_version`).
 * Never sent to the browser; decrypted only on the server when calling the provider.
 */
export const propertySecret = pgTable(
  'property_secret',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    /** What it is, e.g. `khalti.secret_key`. */
    name: text('name').notNull(),
    /** base64(iv ‖ ciphertext ‖ tag). */
    ciphertext: text('ciphertext').notNull(),
    keyVersion: smallint('key_version').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('property_secret_name_unique').on(t.propertyId, t.name),
    check('property_secret_name', sql`${t.name} ~ '^[a-z_]+\\.[a-z_]+$'`),
  ],
);

/**
 * One request for money through a gateway, for a folio window. `created` → `pending` once the provider
 * gave a reference (Khalti `pidx`) → `succeeded` (with the ledger payment), `failed` or `expired`;
 * `refunded` once the whole payment went back through the gateway.
 */
export const paymentIntent = pgTable(
  'payment_intent',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    folioId: uuid('folio_id').notNull(),
    provider: paymentProviderEnum('provider').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    status: paymentIntentStatusEnum('status').notNull().default('created'),
    testMode: boolean('test_mode').notNull(),
    providerRef: text('provider_ref'),
    /** Where the guest pays (Khalti's payment page); shown as a link and a QR code. */
    paymentUrl: text('payment_url'),
    /** What to show as a QR code for the guest to scan (Fonepay's EMV payload; Unit 4.6). */
    qrPayload: text('qr_payload'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** The provider's transaction id once paid (needed for a gateway refund). */
    transactionId: text('transaction_id'),
    /** Why it failed, in the provider's words or ours (`amount_mismatch`). */
    failure: text('failure'),
    /** The provider's last lookup response, for support. */
    raw: jsonb('raw'),
    paymentId: uuid('payment_id'),
    /** Where the guest's browser goes after the provider's page, built by the server (the hotel site's booking page, Unit 10.3). */
    returnUrl: text('return_url'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'payment_intent_folio_fk', columns: [t.orgId, t.propertyId, t.folioId], foreignColumns: [folio.orgId, folio.propertyId, folio.id] }),
    foreignKey({ name: 'payment_intent_payment_fk', columns: [t.paymentId], foreignColumns: [payment.id] }),
    unique('payment_intent_provider_ref_unique').on(t.provider, t.providerRef),
    unique('payment_intent_payment_unique').on(t.paymentId),
    index('payment_intent_folio_idx').on(t.folioId),
    index('payment_intent_open_idx').on(t.status).where(sql`${t.status} in ('created', 'pending')`),
    check('payment_intent_amount', sql`${t.amountMinor} > 0`),
    check('payment_intent_succeeded', sql`(${t.status} = 'succeeded' or ${t.status} = 'refunded') = (${t.paymentId} is not null)`),
  ],
);
