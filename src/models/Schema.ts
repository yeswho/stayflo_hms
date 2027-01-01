// drizzle-kit entry point and the schema passed to the Drizzle client.
// Each feature owns its tables in src/features/<domain>/schema.ts; re-export them here.
// Relative paths only: drizzle-kit loads this file without the `@/` alias.

export * from '../features/accounting/schema';
export * from '../features/channels/schema';
export * from '../features/city-ledger/schema';
export * from '../features/consolidation/schema';
export * from '../features/events/schema';
export * from '../features/folio/schema';
export * from '../features/frontdesk/schema';
export * from '../features/guests/schema';
export * from '../features/housekeeping/schema';
export * from '../features/imports/schema';
export * from '../features/inventory/schema';
export * from '../features/invoicing/schema';
export * from '../features/maintenance/schema';
export * from '../features/night-audit/schema';
export * from '../features/notifications/schema';
export * from '../features/partners/schema';
export * from '../features/payables/schema';
export * from '../features/payments/schema';
export * from '../features/platform/schema';
export * from '../features/rates/schema';
export * from '../features/reports/schema';
export * from '../features/reservations/schema';
export * from '../features/restaurant/schema';
export * from '../features/stores/schema';
export * from '../features/tenancy/schema';
export * from '../features/website/schema';
export * from '../server/schema';
